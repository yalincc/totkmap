"""Local map, private game telemetry and explicitly paired mobile companions."""
import http.server, ipaddress, json, math, mimetypes, os, secrets, socket, sys, threading, time
from pathlib import Path
from urllib.parse import urlsplit, unquote

root = Path(__file__).resolve().parent / "Map"
support = Path.home() / "Library/Application Support/TOTKMapMac"
saveRoot = Path.home() / "Library/Application Support/MacNativeGames/TOTK2/profile/save"
endpoint = support / "player.sock"
secret = secrets.token_hex(24)
last, goal, sharing, sync = None, None, None, False
lan = None
progress = None
targetLock = threading.Lock()
targetRev = 0

def player(data):
    x, y, z = map(float, data.split())
    if not all(math.isfinite(a) and abs(a) < 100000 for a in (x,y,z)):
        raise ValueError()
    return dict(ok=True, gx=x, gy=-z, gz=round(y-105, 3), mx=z, my=x,
                source="MNG NS2", verified=True)

dragon_sample = None
dragon_ids = (('farosh','费罗龙'),('dinraal','奥尔龙'),('naydra','聂尔龙'),('light','白龙'))

def parse_dragons(data):
    values = list(map(float, data.split()))
    if len(values) != 12: raise ValueError()
    result = []
    for i,(key,name) in enumerate(dragon_ids):
        x,h,z = values[3*i:3*i+3]
        if not (abs(x)<=6000 and abs(z)<=6000 and -1000<=h<=3000 and any((x,h,z))):
            raise ValueError()
        zone = 'sky' if key=='light' else ('depths' if h < -80 else 'surface')
        result.append(dict(id=key,name=name,x=x,y=z,z=h,zone=zone))
    return result

def dragons():
    now = time.monotonic()
    pos, sample = last, dragon_sample
    if pos and now-pos[0]<2:
        try: endpoint.with_suffix('.sock.dragons').touch()
        except OSError: pass
        if sample and now-sample[0]<3:
            return dict(ok=True,dragons=sample[1])
    return dict(ok=False,dragons=[])

def receive(sock):
    global last, dragon_sample
    while True:
        data = sock.recv(256)
        try:
            if data.startswith(b'D '):
                dragon_sample = time.monotonic(), parse_dragons(data[2:])
            else:
                last = time.monotonic(), player(data)
        except (ValueError, OverflowError):
            continue

def latest():
    if not sync: return None
    files = []
    for path in saveRoot.glob('*/slot_*/progress.sav'):
        try:
            st = path.stat()
            if 0 < st.st_size < 16*1024**2 and path.resolve().is_relative_to(saveRoot.resolve()) and time.time()-st.st_mtime > 1:
                files.append((st.st_mtime_ns, path))
        except OSError: pass
    return max(files, default=None)

def snapshot(local):
    sample = last
    status = dict(sample[1]) if sample and time.monotonic()-sample[0] < 2 else dict(ok=False)
    with targetLock:
        status.update(target=goal, targetRev=targetRev)
    shared = progress
    if sync and shared and sharing:
        status['sharedGen'] = shared[0]
    if local and sharing and sync:
        status['publishProgress'] = True
    if local:
        f = latest()
        if f: status['progressGen'] = str(f[0])
    return status

class Handler(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    def log_message(self,*args): pass
    def setup(self):
        super().setup()
        self.connection.settimeout(12)
    def reply(self, body, code=200, mime="application/json", headers=None, cache=False):
        if not isinstance(body, bytes): body = json.dumps(body,allow_nan=False).encode()
        self.send_response(code)
        self.send_header("Content-Type",mime)
        self.send_header("Content-Length",str(len(body)))
        self.send_header("Cache-Control","private, max-age=86400" if cache else "no-store")
        self.send_header("Referrer-Policy","no-referrer")
        self.send_header("X-Content-Type-Options","nosniff")
        self.send_header("Content-Security-Policy", "default-src 'self' blob: data:; script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:; style-src 'self' 'unsafe-inline'; connect-src 'self' blob: data:; frame-ancestors 'none'; object-src 'none'")
        for k,v in (headers or {}).items(): self.send_header(k,v)
        self.end_headers()
        self.wfile.write(body)
    def auth(self):
        self.local = self.server is localServer
        addr, port = self.server.server_address
        host = f"{addr}:{port}"
        token = secret if self.local else sharing
        if not token or self.headers.get('Host') != host or self.headers.get('Origin', 'http://'+host) != 'http://'+host:
            return False
        return ('mapkey='+token) in self.headers.get('Cookie','').split('; ')
    def do_POST(self):
        global goal, targetRev, progress
        path = urlsplit(self.path).path
        try:
            size = int(self.headers.get('Content-Length', '0'))
        except ValueError:
            size = 0
        if (not self.auth() or path not in ('/target', '/completion')
                or (path == '/completion' and not self.local)
                or not 0 < size <= (8192 if path == '/target' else 2**21)):
            self.close_connection = True
            return self.reply({}, 403)
        try:
            d = json.loads(self.rfile.read(size))
            if not isinstance(d, dict): raise ValueError()
            json.dumps(d, allow_nan=False)
            if path == '/completion':
                f = latest()
                if not sharing or not f or str(f[0]) != d.get('gen'):
                    return self.reply({}, 409)
                if not (isinstance(d['doneIds'], list) and isinstance(d['counts'], dict)
                        and isinstance(d['questDone'], dict)): raise ValueError()
                progress = (d['gen'], {k:d[k] for k in ('counts','doneIds','questDone')})
                return self.reply({'ok':True})
            value = None
            if d.get('clear') is not True:
                for k in ('x','y','z'):
                    if k == 'z' and d.get(k) is None: continue
                    if type(d[k]) not in (float,int) or abs(d[k]) > 100000: raise ValueError()
                if d.get('layer') not in (None,18,19,20): raise ValueError()
                for k in ('name','type','id'):
                    v = d.get(k)
                    if v is not None and (type(v) not in (str,int) or len(str(v))>256
                            or any(c in str(v) for c in '<>')): raise ValueError()
                value = {k:d.get(k) for k in ('x','y','z','name','layer','id','type')}
            with targetLock:
                if not self.auth(): return self.reply({},403)
                goal = value
                targetRev += 1
            self.reply({'ok':True})
        except (ValueError, KeyError, TypeError, OverflowError, RecursionError):
            self.reply({},400)
    def do_GET(self):
        path=unquote(urlsplit(self.path).path)
        valid=self.auth()
        token=secret if self.local else sharing
        if token and path == '/pair/'+token:
            return self.reply(b'',302,headers={'Location':'/' if self.local else '/?follow=1',
                'Set-Cookie':'mapkey='+token+'; HttpOnly; SameSite=Lax; Path=/'})
        if not valid: return self.reply({},403)
        if path=='/completion' and not self.local:
            shared = progress
            if not sync or not shared: return self.reply({},404)
            return self.reply(dict(shared[1],gen=shared[0]))
        if path=='/pos': return self.reply(snapshot(self.local))
        if path=='/dragons': return self.reply(dragons())
        if path=='/save' and self.local:
            f=latest()
            if f:
                try: return self.reply(f[1].read_bytes(),mime='application/octet-stream',headers={'X-Save-Slot':f[1].parent.name})
                except OSError: pass
            return self.reply({},404)
        if path in ('/ui-prefs','/manual-marks','/progress','/hud/config'): return self.reply({})
        if path=='/': path='/index.html'
        try:
            file=(root / path.lstrip('/')).resolve()
            if not file.is_relative_to(root) or not file.is_file() or file.name.startswith('.') or file.name=='sw.js':
                return self.reply({},404)
            mime=mimetypes.guess_type(file)[0] or 'application/octet-stream'
            if file.suffix=='.js': mime='application/javascript'
            return self.reply(file.read_bytes(), mime=mime,cache=path.startswith(('/tiles_obj/','/assets/')))
        except (OSError, ValueError): return self.reply({},404)

class Server(http.server.ThreadingHTTPServer):
    request_queue_size=80
    def handle_error(self,request,client_address):
        if not isinstance(sys.exc_info()[1],(BrokenPipeError,ConnectionResetError,TimeoutError)):
            super().handle_error(request,client_address)
def host(address, port):
    server = Server((address,port),Handler)
    threading.Thread(target=server.serve_forever,daemon=True).start()
    return server
def notify(**args): print(json.dumps(args),flush=True)
def closeLAN():
    global lan,sharing,progress
    progress=None
    sharing=None
    if lan: lan.shutdown();lan.server_close();lan=None

if __name__=='__main__':
    os.umask(0o077)
    support.mkdir(parents=True,exist_ok=True,mode=0o700)
    localServer=host('127.0.0.1',18766)
    sock=socket.socket(socket.AF_UNIX,socket.SOCK_DGRAM)
    endpoint.unlink(missing_ok=True)
    sock.bind(str(endpoint))
    threading.Thread(target=receive,args=(sock,),daemon=True).start()
    notify(url='http://127.0.0.1:18766/pair/'+secret)
    try:
        for line in sys.stdin:
            cmd=line.strip()
            if cmd=='stop':break
            if cmd=='sync':
                sync=True
                f=latest()
                notify(slot=f[1].parent.name if f else '')
            if cmd=='nosync':sync=False;progress=None
            if cmd=='unshare':closeLAN()
            if cmd.startswith('share '):
                closeLAN()
                try:
                    ip=ipaddress.IPv4Address(cmd.split()[1])
                    if not ip.is_private or ip.is_loopback: raise ValueError()
                    lan=host(str(ip),0)
                    sharing=secrets.token_hex(16)
                    notify(link=f'http://{ip}:{lan.server_port}/pair/{sharing}')
                except (OSError,ValueError):notify(error='LAN')
    finally:
        closeLAN()
        endpoint.unlink(missing_ok=True)
