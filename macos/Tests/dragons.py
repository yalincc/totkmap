import os,socket,subprocess,sys,tempfile,threading,time,json,http.client
from pathlib import Path
sys.path.insert(0,'.')
from dragon_rails import generate
generate()
sys.path.insert(0,'Sources')
import service as s
s.root=Path('out/王国地图.app/Contents/Resources/Map').resolve()
class Probe(s.Handler):
    def reply(self,body,code=200,mime='application/json',headers=None,cache=False):
        if self.path=='/desktop.js':
            # Keep the probe open until the new layer has rendered its markers.
            body=body.replace(b'live:p.located',b'live:p.located && window.verifiedLayer===TOTK.state.layer')
            body+=b"""
setInterval(()=>{
 if (!window.DragonLayer) return;
 const layer=TOTK.state.layer;
 const id={18:229,19:230,20:231}[layer];
 if (!TOTK.state.selected[id]) {TOTK.state.selected[id]=true;DragonLayer.render();}
 if (document.querySelectorAll('.dlg-live').length===(layer===20?1:3))
   fetch('/probe/'+layer).then(()=>window.verifiedLayer=layer);
},300);
"""
        if self.path.startswith('/probe/'): seen.add(int(self.path.split('/')[-1]))
        return super().reply(body,code,mime,headers,cache)
seen=set()
s.localServer=s.host('127.0.0.1',0)
s.localServer.RequestHandlerClass=Probe
s.sharing='test'
phone=s.host('127.0.0.1',0)
def query(server,key,status=200):
    c=http.client.HTTPConnection(*server.server_address)
    c.request('GET','/dragons?t=1',headers={'Cookie':'mapkey='+key})
    r=c.getresponse()
    assert r.status==status
    return json.loads(r.read())
with tempfile.TemporaryDirectory(dir='/tmp') as d:
    s.endpoint=Path(d)/'Library/Application Support/TOTKMapMac/player.sock'
    s.endpoint.parent.mkdir(parents=True)
    sock=socket.socket(socket.AF_UNIX,socket.SOCK_DGRAM)
    sock.bind(str(s.endpoint))
    threading.Thread(target=s.receive,args=(sock,),daemon=True).start()
    subprocess.run(['clang','Tests/dragons.c','-o',d+'/sample'],check=True)
    s.last=time.monotonic(),s.player('42 225 -350')
    query(phone,'bad',403)
    assert not query(s.localServer,s.secret)["ok"]
    proc=subprocess.Popen([d+'/sample'],env=dict(os.environ,HOME=d))
    for _ in range(40):
        s.last=time.monotonic(),s.player("42 225 -350")
        if s.dragon_sample: break
        time.sleep(.1)
    payload=query(phone,s.sharing)
    assert payload['ok'] and [x['zone'] for x in payload['dragons']]==['surface','surface','depths','sky'],payload
    assert proc.wait()==0
    s.last=(0,s.last[1])
    assert not query(s.localServer,s.secret)["ok"]
    print('PASS bridge, socket, pairing, expiry')
    s.sync=False
    s.goal=dict(x=300,y=300,name='test',layer=18)
    p=subprocess.Popen(['out/webtest'],stdin=subprocess.PIPE,text=True)
    p.stdin.write(f'http://127.0.0.1:{s.localServer.server_port}/pair/{s.secret}\n')
    p.stdin.close()
    t=time.monotonic()
    while p.poll() is None:
        height=[225,2105,-600][int((time.monotonic()-t)/4)%3]
        s.last=time.monotonic(),s.player(f'42 {height} -350')
        s.dragon_sample=time.monotonic(),payload['dragons']
        time.sleep(.2)
    print('WebKit dragon layers',seen)
    assert p.returncode==0 and seen=={18,19,20}
