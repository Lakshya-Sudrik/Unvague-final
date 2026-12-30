const { mkdirSync, copyFileSync } = require('node:fs');
const { join } = require('node:path');

const publicFiles = [
  'index.html', 'about.html', 'work.html', 'login.html', 'workspace.html',
  'app.js', 'api.js', 'i18n.js', 'logo.js', 'brand.css', 'public.css',
  'styles.css', 'unvague.png'
];
const output = join(__dirname, 'public');
mkdirSync(output, { recursive: true });
for (const file of publicFiles) {
  copyFileSync(join(__dirname, file), join(output, file));
}
