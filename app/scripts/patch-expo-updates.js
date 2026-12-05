// Обновления приложения лежат на GitHub простыми файлами (ветка «updates», см. .github/workflows/app-update.yml).
// GitHub не умеет отдавать заголовок «expo-protocol-version», без которого expo-updates на iPhone
// отказывается от обновления. Правка: нет заголовка — считаем, что протокол 1 (формат у нас именно такой).
// Запускается само после npm install / npm ci (postinstall), поэтому попадает и в сборку в GitHub Actions.
const fs = require('fs');
const path = require('path');

const file = path.join(
  __dirname,
  '..',
  'node_modules',
  'expo-updates',
  'ios',
  'EXUpdates',
  'AppLoader',
  'ResponseHeaderData.swift',
);
if (!fs.existsSync(file)) {
  console.log('patch-expo-updates: expo-updates не установлен — пропускаю');
  process.exit(0);
}
const src = fs.readFileSync(file, 'utf8');
const MARK = '// pal: no header = protocol 1';
if (src.includes(MARK)) process.exit(0);

const from = /lazy var protocolVersion: Int\? = \{\s*self\.protocolVersionRaw\.let \{ it in\s*Int\(it\)\s*\}\s*\}\(\)/;
if (!from.test(src)) {
  // expo-updates обновился и код поменялся — лучше упасть, чем тихо собрать приложение без обновлений
  console.error('patch-expo-updates: не нашёл, что править в ResponseHeaderData.swift — проверь новую версию expo-updates');
  process.exit(1);
}
const to = `lazy var protocolVersion: Int? = {
    ${MARK}
    guard let raw = self.protocolVersionRaw else {
      return 1
    }
    return Int(raw)
  }()`;
fs.writeFileSync(file, src.replace(from, to));
console.log('patch-expo-updates: готово');
