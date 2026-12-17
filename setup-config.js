const { normalizeBaseUrl } = require('./openclaw');

function validateDirect(payload, saved = {}) {
    const address = String(payload?.apiBaseUrl || '').trim();
    const key = String(payload?.apiKey || '').trim();
    const apiModel = String(payload?.apiModel || '').trim();
    if (!address && !key && !apiModel) return null;
    if (!address || !apiModel || (!key && !saved.apiKey)) throw Error('请填全 API 地址、密钥和模型名称。');
    if (/\s/.test(address) || !/^https?:\/\//i.test(address)) throw Error('请输入完整的 http:// 或 https:// 地址。');
    let url;
    try { url = new URL(address); } catch { throw Error('API 地址无效，请检查后重试。'); }
    if (!url.hostname || url.username || url.password || url.search || url.hash) throw Error('请使用不含账号、参数或片段的 API 地址。');
    const apiBaseUrl = normalizeBaseUrl(address);
    if (!key && apiBaseUrl !== normalizeBaseUrl(saved.apiBaseUrl)) throw Error('地址已更换，请重新填写对应的密钥。');
    const apiKey = key || saved.apiKey;
    if (/^YOUR_|\s/i.test(apiKey) || /^YOUR_|\s/i.test(apiModel)) throw Error('请检查密钥和模型名，不要使用示例值或空格。');
    return { apiBaseUrl, apiKey, apiModel };
}
module.exports = { validateDirect };
