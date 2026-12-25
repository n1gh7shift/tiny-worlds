"""Load processor/ (the button logger) into program slot 1 of a 4-Series processor.
Build first: dotnet build -c Release processor
Usage: python deploy_processor.py <processor-ip>   Login: CP4_AUTH env var, as user:password."""
import os, sys, time
import paramiko

user, _, pw = os.environ['CP4_AUTH'].partition(':')
c = paramiko.SSHClient()
c.set_missing_host_key_policy(paramiko.AutoAddPolicy())
c.connect(sys.argv[1], username=user, password=pw, look_for_keys=False, allow_agent=False, timeout=15)
here = os.path.dirname(os.path.abspath(__file__))
with c.open_sftp() as s:
    s.put(os.path.join(here, 'processor/bin/Release/net8.0/TinyWorlds.cpz'), '/program01/TinyWorlds.cpz', confirm=False)
sh = c.invoke_shell(width=200)
time.sleep(1)
sh.send('progload -p:1\r')
out, end = '', time.time() + 60
while time.time() < end and 'Browser at IPID' not in out:
    if sh.recv_ready():
        out += sh.recv(65535).decode(errors='replace')
    time.sleep(0.1)
c.close()
print(out.strip())
sys.exit(0 if 'Browser at IPID' in out else 1)
