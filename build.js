'use strict';
// Builds dist/playlist-editor.html (one self-contained file) from src/.
const fs = require('fs'), path = require('path');
const read = f => fs.readFileSync(path.join(__dirname, 'src', f), 'utf8');
function compose() {
  return read('index.html')
    .replace(/<!--@style ([^>]*?)-->/g, (_, l) => '<style>\n' + l.trim().split(/\s+/).map(read).join('') + '</style>')
    .replace(/<!--@script ([^>]*?)-->/g, (_, l) => '<script>\n' + l.trim().split(/\s+/).map(read).join('') + '</script>');
}
if (require.main === module) {
  fs.mkdirSync(path.join(__dirname, 'dist'), { recursive: true });
  fs.writeFileSync(path.join(__dirname, 'dist', 'playlist-editor.html'), compose());
  console.log('built dist/playlist-editor.html');
}
module.exports = { compose };
