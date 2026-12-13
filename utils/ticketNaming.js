// Keep meaningful non-English product/subject names; remove channel-unsafe punctuation.
function sanitizeName(input, limit = 100) {
    return String(input || '').normalize('NFKC').toLowerCase()
        .replace(/[^\p{L}\p{N}\p{M}_-]+/gu, '-')
        .replace(/-+/g, '-').replace(/^-+|-+$/g, '')
        .slice(0, limit).replace(/[\uD800-\uDBFF]$/u, '').replace(/-+$/g, '');
}

function ticketName(type, answers, number) {
    const label = type.key === 'support' ? 'Subject' : 'Product';
    const answer = answers.find(a => a.name?.toLowerCase() === label.toLowerCase())?.value;
    const source = answer && answer.trim().toLowerCase() !== 'not provided' ? answer : type.channelPrefix;
    const suffix = `-${String(number).padStart(4, '0')}`;
    return `${sanitizeName(source, 100 - suffix.length) || type.channelPrefix}${suffix}`;
}

module.exports = { sanitizeName, ticketName };
