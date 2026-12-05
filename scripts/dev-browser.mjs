import { spawn } from 'node:child_process';
import { resolve } from 'node:path';

// The normal Vibe-Wizard development flow is browser-first. Keep the IWSDK
// managed Scene Editor available only through the explicit dev:iwsdk command.
const viteBin = resolve('node_modules/vite/bin/vite.js');
const child = spawn(process.execPath, [viteBin, '--host', '0.0.0.0', '--port', '8081'], {
  stdio: 'inherit',
  env: { ...process.env, VIBE_WIZARD_BROWSER_ONLY: '1' },
});

child.on('error', (error) => {
  console.error('Could not start the Vibe-Wizard browser workbench:', error);
  process.exitCode = 1;
});
child.on('exit', (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  else process.exitCode = code ?? 1;
});
