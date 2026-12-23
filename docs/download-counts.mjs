// Only files offered as desktop installers / portable apps. Update ZIPs are separate.
export function releaseCounts(releases) {
    const rows = [];
    for (const r of releases) {
        if (r.draft || r.prerelease) continue;
        const row = {tag:r.tag_name,mac:0,setup:0,portable:0,total:0,adoptions:null};
        for (const asset of r.assets) {
            if (asset.name === 'Blumi-adoption.txt' && asset.state === 'uploaded') {
                row.adoptions = asset.download_count;
                continue;
            }
            const match = /^lanbao-pet-[\d.]+-(?:DamerLiu_made-)?(?:arm64|x64)(\.dmg|-setup\.exe|\.exe)$/.exec(asset.name);
            if (!match || asset.state !== 'uploaded') continue;
            const key = {'.dmg':'mac','-setup.exe':'setup','.exe':'portable'}[match[1]];
            row[key] += asset.download_count;
            row.total += asset.download_count;
        }
        rows.push(row);
    }
    return rows;
}
