// import modules
const express = require('express'); // Express framework
const path = require('path'); // to handle file dir paths

const app = express();

app.use(express.json()); // parse incoming JSON data for POST requests from frontend (not read-only)
app.use(express.static(path.join(__dirname, 'public'))); // configure server to serve static files from public dir (route def order matters)

// fetch word entry from Free Dictionary API
async function fetchDictionaryWord(word) {
    const url = `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word)}`;
    const res = await fetch(url, {
        method: 'GET',
        headers: {
            // identify application when calling Free Dictionary API (workaround attempt at Vercel block)
            'User-Agent': 'WordQuizzerApp/1.0'
        }
    });

    if (!res.ok) {
        return { error: `dictionary lookup failed with status ${res.status}`, status: res.status };
    }

    const entries = await res.json();
    const firstEntry = Array.isArray(entries) ? entries[0] : null;
    const meanings = Array.isArray(firstEntry?.meanings) ? firstEntry.meanings : [];

    // pick first meaning that has both part of speech and definition text
    let chosenPos = '';
    let chosenDef = '';
    const synonyms = new Set();

    for (const meaning of meanings) {
        if (Array.isArray(meaning.synonyms)) {
            meaning.synonyms.forEach((s) => {
                if (s && !s.includes(' ')) synonyms.add(s.toLowerCase());
            });
        }

        const defs = Array.isArray(meaning.definitions) ? meaning.definitions : [];
        for (const d of defs) {
            if (Array.isArray(d.synonyms)) {
                d.synonyms.forEach((s) => {
                    if (s && !s.includes(' ')) synonyms.add(s.toLowerCase());
                });
            }
            if (!chosenDef && d.definition && meaning.partOfSpeech) {
                chosenPos = meaning.partOfSpeech.toLowerCase();
                chosenDef = d.definition;
            }
        }
    }

    if (!chosenDef || !chosenPos) {
        return { error: 'incomplete definition data returned for word', status: 404 };
    }

    synonyms.delete(word.toLowerCase());

    return {
        status: 200,
        payload: {
            word: (firstEntry.word || word).toLowerCase(),
            partOfSpeech: chosenPos,
            definition: chosenDef,
            synonyms: [...synonyms].slice(0, 6)
        }
    };
}

// endpoint returning quiz data for requested word
app.get('/api/quiz-word', async (request, response) => {
    const rawWord = (request.query.word || '').trim().toLowerCase();

    if (!rawWord) {
        return response.status(400).json({ error: 'word query parameter is required' });
    }

    try {
        const result = await fetchDictionaryWord(rawWord);
        if (result.error) {
            return response.status(result.status).json({ error: result.error });
        }
        return response.json(result.payload);
    } catch (err) {
        console.error('error querying Free Dictionary API:', err);
        return response.status(500).json({ error: 'internal server error querying Free Dictionary API' });
    }
});

// (optional) endpoint pulling candidate words from active Canvas assignments
app.get('/api/canvas-words', async (request, response) => {
    const authHeader = request.headers.authorization;
    const rawDomain = (request.query.domain || '').trim();
    // remove protocol prefix and trailing slashes so domain stays host-only
    const domain = rawDomain.replace(/^https?:\/\//, '').replace(/\/+$/, '');

    if (!authHeader || !domain) {
        return response.status(400).json({ error: 'authorization header and Canvas domain are required' });
    }

    try {
        const coursesRes = await fetch(`https://${domain}/api/v1/courses?enrollment_state=active`, {
            headers: { Authorization: authHeader }
        });

        if (!coursesRes.ok) {
            return response.status(coursesRes.status).json({ error: 'unable to authenticate with Canvas LMS' });
        }

        const courses = await coursesRes.json();
        const collectedWords = new Set();

        for (const course of Array.isArray(courses) ? courses.slice(0, 6) : []) {
            if (!course.id) continue;
            const assignRes = await fetch(`https://${domain}/api/v1/courses/${course.id}/assignments?per_page=15`, {
                headers: { Authorization: authHeader }
            });

            if (!assignRes.ok) continue;
            const assignments = await assignRes.json();

            for (const item of Array.isArray(assignments) ? assignments : []) {
                const combinedText = `${item.name || ''} ${item.description || ''}`
                    .replace(/<[^>]+>/g, ' ')
                    .toLowerCase();
                const words = combinedText.match(/[a-z]{7,}/g) || [];
                for (const w of words) {
                    collectedWords.add(w);
                    if (collectedWords.size >= 20) break;
                }
                if (collectedWords.size >= 20) break;
            }
            if (collectedWords.size >= 20) break;
        }

        return response.json({ words: [...collectedWords] });
    } catch (err) {
        console.error('error fetching Canvas words:', err);
        return response.status(500).json({ error: 'failed to load words from Canvas' });
    }
});

// route root path to explainer.html
app.get('/', (request, response) => {
    response.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// export app for Vercel
module.exports = app;

// listen for incoming HTTP network requests (if run locally)
if (require.main === module) { // require.main = entry point file executed by Node, module = current JS file; only true when run from terminal
    const PORT = process.env.PORT || 3000; // process.env.PORT = environment var PORT set by host provider, 3000 = fallback for when running on PC
    app.listen(PORT, () => {
        console.log(`Server running on http://localhost:${PORT}`);
    });
}