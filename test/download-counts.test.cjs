const test = require('node:test');
const assert = require('node:assert/strict');

test('官网按正式版区分 Mac、Windows 安装版和便携版，不重复计入更新文件', async () => {
    const {releaseCounts} = await import('../docs/download-counts.mjs');
    const asset = (suffix, download_count=100, state='uploaded') =>
        ({name:'lanbao-pet-2.7.0-'+suffix,download_count,state});
    const release = {tag_name:'v2.7.0',assets:[
        asset('x64-setup.exe',8),asset('arm64-setup.exe',2),asset('arm64.dmg',6),asset('x64.dmg',1),
        asset('x64.exe',4),asset('arm64.exe',1),asset('x64.zip'),asset('arm64-setup.exe.blockmap'),
        asset('arm64.dmg.blockmap'),asset('x64.exe',40,'starter'),asset('unknown.exe')
    ]};
    assert.deepEqual(releaseCounts([{...release,draft:true},release,{...release,prerelease:true}]),
        [{tag:'v2.7.0',mac:7,setup:10,portable:5,total:22}]);
    assert.deepEqual(releaseCounts([]),[]);
});
