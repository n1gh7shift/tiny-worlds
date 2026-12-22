// Minimal Crestron plumbing: CrComLib + WebXPanel only (no CH5 shell template).
// On a TSW panel CrComLib talks to the processor natively; in a desktop browser
// WebXPanel opens the CIP websocket. URL params (all optional) match the shell
// template's: ?host=&port=&roomid=&ipid=&authtoken=

export function initCrestron(onStatus) {
  const CrComLib = window.CrComLib;
  const WXP = window.WebXPanel;
  if (!CrComLib) {
    onStatus('CrComLib not loaded');
    return;
  }

  CrComLib.subscribeState('b', 'Csig.All_Control_Systems_Online_fb', (online) =>
    onStatus(online ? 'processor online' : 'processor offline'));

  if (!WXP || WXP.runsInContainerApp()) return; // native panel: nothing else to do

  const q = {};
  for (const [k, v] of new URLSearchParams(location.search)) q[k.toLowerCase()] = v;
  const host = q.host || location.hostname;
  if (!host) {
    onStatus('preview (no processor)');
    return;
  }

  const Panel = WXP.getWebXPanel(true);
  if (!Panel.isActive) return;
  const ev = Panel.WebXPanelEvents;
  Panel.WebXPanel.addEventListener(ev.CONNECT_CIP, () => onStatus('XPanel connected'));
  Panel.WebXPanel.addEventListener(ev.DISCONNECT_CIP, () => onStatus('XPanel disconnected'));
  Panel.WebXPanel.addEventListener(ev.AUTHENTICATION_FAILED, () => onStatus('XPanel auth failed'));
  Panel.WebXPanel.addEventListener(ev.ERROR_WS, () => onStatus('XPanel connection error'));
  Panel.WebXPanel.initialize({
    host,
    port: q.port || 49200,
    roomId: q.roomid || '',
    ipId: q.ipid || '0x03',
    authToken: q.authtoken,
    tokenSource: '',
    tokenUrl: '',
  });
  onStatus('XPanel connecting…');
}
