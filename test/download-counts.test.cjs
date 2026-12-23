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
        [{tag:'v2.7.0',mac:7,setup:10,portable:5,total:22,adoptions:null}]);
    assert.deepEqual(releaseCounts([]),[]);
});

test('领养回执单独统计，区分零份、历史未启用和未上传成功', async () => {
    const {releaseCounts} = await import('../docs/download-counts.mjs');
    const release = (n, state='uploaded') => ({tag_name:'v2.7.0',assets:[
        {name:'Blumi-adoption.txt',download_count:n,state},
        {name:'lanbao-pet-2.7.0-x64-setup.exe',download_count:9,state:'uploaded'}
    ]});
    const rows = releaseCounts([release(3),release(0),release(4,'starter')]);
    assert.deepEqual(rows.map(r=>[r.adoptions,r.total]),[[3,9],[0,9],[null,9]]);
});

test('同一版本的官网署名包与原包合计，不混入校验文件和回执', async () => {
    const {releaseCounts} = await import('../docs/download-counts.mjs');
    const assets = ['arm64.dmg','DamerLiu_made-x64.dmg','DamerLiu_made-arm64-setup.exe',
        'DamerLiu_made-x64.exe','DamerLiu_made-arm64-setup.exe.blockmap'].map(suffix => ({
        name:'lanbao-pet-2.7.0-'+suffix, state:'uploaded', download_count:1
    }));
    assert.deepEqual(releaseCounts([{tag_name:'v2.7.0',assets}]),
        [{tag:'v2.7.0',mac:2,setup:1,portable:1,total:4,adoptions:null}]);
});
