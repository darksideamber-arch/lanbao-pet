const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { prepare } = require('../scripts/release-files.cjs');
const { version } = require('../package.json');
const yaml = require('js-yaml');

test('缺少任一架构时不生成清单，Windows 不会选到便携版，摘要来自真实文件', t => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(),'lanbao-update-'));
    t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
    for (const arch of ['x64','arm64']) {
        for (const ext of ['.zip','.dmg','-setup.exe','.exe']) {
            const file = 'lanbao-pet-'+version+'-'+arch+ext;
            fs.writeFileSync(path.join(root,file),file);
            if (ext !== '.exe') fs.writeFileSync(path.join(root,file+'.blockmap'),'test');
        }
        if (arch === 'x64') {
            assert.throws(()=>prepare(root),/arm64/);
            assert.ok(!fs.existsSync(path.join(root,'latest.yml')));
        }
    }
    assert.equal(prepare(root).length,17);
    for (const [name,count] of [['latest.yml',2],['latest-mac.yml',4]]) {
        const info = yaml.load(fs.readFileSync(path.join(root,name),'utf8'));
        assert.equal(info.version,version);
        assert.equal(info.files.length,count);
        for (const arch of ['x64','arm64']) {
            const matches = info.files.filter(f=>f.url.includes(arch));
            assert.equal(matches.length,count/2);
            for (const f of matches) {
                if (count===2) assert.match(f.url,/-setup\.exe$/);
                assert.equal(f.sha512,createHash('sha512').update(f.url).digest('base64'));
                assert.equal(f.size,Buffer.byteLength(f.url));
            }
        }
    }
});
