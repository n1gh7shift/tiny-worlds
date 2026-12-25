"""Load out/tiny-worlds.ch5z onto a touchpanel, replacing its current project.
(ch5-cli 2.0.0 deploy fails on Node 26: "isDate is not a function".)
Usage: python deploy.py <panel-ip> [user]   Password: PANEL_PW env var, or prompted."""
import getpass, os, sys, time
import paramiko

host, user = sys.argv[1], (sys.argv[2] if len(sys.argv) > 2 else 'admin')
c = paramiko.SSHClient()
c.set_missing_host_key_policy(paramiko.AutoAddPolicy())
c.connect(host, username=user, password=os.environ.get('PANEL_PW') or getpass.getpass(),
          look_for_keys=False, allow_agent=False, timeout=15)
src = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'out', 'tiny-worlds.ch5z')
with c.open_sftp() as s:
    s.put(src, 'display/tiny-worlds.ch5z', confirm=False)
sh = c.invoke_shell()
time.sleep(1)
sh.send('projectload\r')
out, end = '', time.time() + 60
while time.time() < end and 'Restarting UI' not in out:
    if sh.recv_ready():
        out += sh.recv(65535).decode(errors='replace')
    time.sleep(0.1)
c.close()
print(out.strip())
sys.exit(0 if 'Success' in out else 1)
