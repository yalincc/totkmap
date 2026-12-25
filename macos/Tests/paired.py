"""Test real completion sync and simulated navigation with isolated WebKit clients."""
import secrets, subprocess, sys, time
from pathlib import Path
sys.path.insert(0, 'Sources')
import service as s

s.root = Path('out/王国地图.app/Contents/Resources/Map').resolve()
s.sync = True
assert s.latest(), 'Requires a local MNG save'
s.localServer = s.host('127.0.0.1', 0)
s.sharing = secrets.token_hex(16)
phone = s.host('127.0.0.1', 0)

class Phone(s.Handler):
    def reply(self, body, code=200, mime='application/json', headers=None, cache=False):
        if self.path == '/desktop.js' and code == 200:
            body += b"""
let sent = false;
setInterval(() => {
  if (!sent && window.LIVENAV?.pos().located && window.macSlot === 'mobile' &&
      Object.keys(TOTK.state.save || {}).length) {
    sent = LIVENAV.navigate({x:300,y:300,layer:18,name:'from phone'});
  }
}, 250);
"""
        return super().reply(body, code, mime, headers, cache)

phone.RequestHandlerClass = Phone
clients = []
for server, token in [(s.localServer, s.secret), (phone, s.sharing)]:
    client = subprocess.Popen(['out/webtest','--save'], stdin=subprocess.PIPE, text=True)
    clients.append(client)
    client.stdin.write(f'http://127.0.0.1:{server.server_port}/pair/{token}\n')
    client.stdin.close()
t = time.monotonic()
while any(client.poll() is None for client in clients):
    height = [225,2105,-600][int((time.monotonic()-t)/4)%3]
    s.last = time.monotonic(), s.player(f'42 {height} -350')
    time.sleep(.2)
assert s.progress and s.goal and s.goal['name'] == 'from phone'
assert all(client.returncode == 0 for client in clients)
print('PASS', {k:len(v) for k,v in s.progress[1].items()})
