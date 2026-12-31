import fs from 'node:fs';
import path from 'node:path';

export function createRotatingFileSink(logPath: string, maxBytes: number): (line: string) => void {
  fs.mkdirSync(path.dirname(logPath), { recursive: true });
  return line => {
    fs.appendFileSync(logPath, line + '\n', { mode: 0o600 });
    if (fs.statSync(logPath).size > maxBytes) {
      // Rename after append closes the file. Replace the backup without deleting it first.
      fs.renameSync(logPath, logPath + '.1');
    }
  };
}
