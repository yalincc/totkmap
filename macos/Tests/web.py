import sys,subprocess as sp,time
from pathlib import Path
sys.path.insert(0,'Sources')
import service as s
s.root=Path('out/王国地图.app/Contents/Resources/Map').resolve()
s.localServer=s.host('127.0.0.1',0)
s.sync='--save' in sys.argv
class HUD(s.Handler):
    def reply(self,body,code=200,mime="application/json",headers=None,cache=False):
        if code==302:headers["Location"]="/?hud=1&follow=1"
        return super().reply(body,code,mime,headers,cache)
if '--hud' in sys.argv:s.localServer.RequestHandlerClass=HUD
s.goal=dict(x=300,y=300,name='test',layer=18)
p=sp.Popen(['out/webtest']+sys.argv[1:],stdin=sp.PIPE,text=True)
p.stdin.write(f'http://127.0.0.1:{s.localServer.server_port}/pair/{s.secret}\n')
p.stdin.close()
t=time.monotonic()
while p.poll()==None:
    height=[225,2105,-600][int((time.monotonic()-t)/4)%3]
    s.last=time.monotonic(),s.player(f'42 {height} -350')
    time.sleep(.2)
sys.exit(p.returncode)
