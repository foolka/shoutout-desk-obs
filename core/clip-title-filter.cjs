const DEFAULT_BLOCKED_WORDS = Object.freeze(['стрик', 'серия']);

// Literal matching avoids regex syntax and tolerates case, Unicode width and spacing.
function filterKey(value) {
	return String(value ?? '').normalize('NFKC').toLowerCase().replace(/ё/gu, 'е').trim().replace(/\s+/gu, ' ');
}

// Missing settings get defaults; an explicitly empty list stays disabled.
function blockedWords(value = DEFAULT_BLOCKED_WORDS) {
	if (!Array.isArray(value) || value.length > 100) throw Error('ЧС названий: до 100 слов или фраз.');
	const result = [];
	for (const entry of value) {
		if (typeof entry !== 'string' || entry.length > 80) throw Error('ЧС названий: каждая строка до 80 символов.');
		const word = filterKey(entry);
		if (word && !result.includes(word)) result.push(word);
	}
	return result;
}

// A substring also excludes inflected words such as "стрики".
function blockedTitle(title, words) {
	const key = filterKey(title);
	return words.some(word => key.includes(word));
}

module.exports = { DEFAULT_BLOCKED_WORDS, blockedWords, blockedTitle };
