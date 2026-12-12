const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const jobs = JSON.parse(fs.readFileSync(process.argv[process.argv.length - 1], 'utf8'));
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1100, height: 1100, show: false, transparent: true, frame: false, backgroundColor: '#00000000', webPreferences: { offscreen: true } });
  await win.loadURL('data:text/html,<html><body style="margin:0;background:transparent"><img id="i" style="display:block"></body></html>');
  for (const j of jobs) {
    const svg = fs.readFileSync(j.svg, 'utf8');
    await win.webContents.executeJavaScript(`new Promise(r=>{const i=document.getElementById('i');i.onload=()=>setTimeout(r,60);i.width=${j.size};i.height=${j.size};i.src='data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}';})`);
    await new Promise((r) => setTimeout(r, 120));
    const img = await win.webContents.capturePage({ x: 0, y: 0, width: j.size, height: j.size });
    fs.writeFileSync(j.out, img.resize({ width: j.size, height: j.size }).toPNG());
  }
  app.quit();
});
