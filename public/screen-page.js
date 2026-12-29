import { base, connect } from './net.js';
import { mountScreen } from './screen.js';
const code = location.pathname.split('/').pop();
const { join } = await (await fetch(`${base}/api/info`)).json();
let screen;
const conn = connect(() => ({ role: 'screen', code, key: location.hash.slice(1) }), m => screen.receive(m), ok => screen.online(ok));
screen = mountScreen(document.getElementById('screen'), { send: m => conn.send(m), join, close: () => conn.close() });
