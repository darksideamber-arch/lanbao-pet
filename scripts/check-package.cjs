const asar = require('@electron/asar');
const fs = require('node:fs');
const path = require('node:path');
const { build, version, author } = require('../package.json');

const file = process.argv[2];
const entries = asar.listPackage(file).map(n=>n.replaceAll('\\','/').replace(/^\//,''));
const denied = /(^|\/)(config\.local\.json|\.env(\..*)?|settings\.json|memory\.json|chat-history\.json|workStatus\.json|.*\.(pem|bak|lanbao|key|p12|log)|skins|Backups)(\/|$)/i;
const privateFiles = entries.filter(n=>denied.test(n));
if (privateFiles.length) throw Error('包含私有文件 '+privateFiles.join(', '));
const root = path.join(__dirname,'..');
const pkg = JSON.parse(asar.extractFile(file,'package.json'));
if (pkg.version !== version) throw Error('应用版本不匹配');
for (const name of ['settings.html','guide.html']) {
    if (!asar.extractFile(file,name).toString().includes(author)) throw Error('缺少作者署名 '+name);
}
for (const name of build.files) {
    if (name.includes('*') || name === 'package.json') continue;
    // ASAR traverses nested directories using the native path separator.
    if (!asar.extractFile(file,path.normalize(name)).equals(fs.readFileSync(path.join(root,name)))) throw Error('打包版本与源码不一致 '+name);
}
for (const name of fs.readdirSync(path.join(file,'..','hooks'))) {
    if (!['lanbao-hook.sh','lanbao-run.sh'].includes(name)) throw Error('额外的 hooks 文件 '+name);
}
console.log('Checked package',version,entries.length,'entries');
