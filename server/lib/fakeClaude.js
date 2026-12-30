/* A stand-in for the Claude API in tests: no network and no cost. Not used by the app. */
const slug = answer => answer.toLowerCase().replace(/[^a-z0-9]+/g, '-');
const reply = json => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(json) }] });

/**
 * write: the clues each write call returns, in order. The solver answers every clue correctly, with a source, except
 * where `solve[clue text]` overrides part of its result. From memory it is sure of nothing unless `sure(clue)` says so. same() is the judge's verdict on answers in different words.
 */
function fakeClaude({ write = [], solve = {}, solveError, same = () => false, sure = () => false }) {
  const calls = [];
  const known = new Map(); // What the solver "knows"
  const queue = [...write];
  const kind = params => Object.keys(params.output_config.format.schema.properties)[0] === 'clues' ? 'write'
    : params.output_config.format.schema.properties.results.items.properties.same ? 'compare'
      : params.output_config.format.schema.properties.results.items.properties.sure ? 'recall' : 'solve';

  async function ask(params) {
    calls.push(structuredClone(params));
    if (kind(params) === 'write') {
      if (!queue.length) throw new Error('No more clues to write');
      const clues = queue.shift();
      clues.forEach(({ clue, answer }) => known.set(clue, answer));
      return reply({ clues });
    }
    const brief = JSON.parse(params.messages[0].content);
    if (kind(params) === 'compare') return reply({ results: brief.map(({ number }) => ({ number, same: same(number) })) });
    if (solveError) throw solveError;
    const results = brief.clues.map(({ number, clue }) => {
      const answer = known.get(clue);
      return { number, answer, source_url: params.tools ? `https://example.org/${slug(answer)}` : '', other_answers: [], could_change: false, ...(kind(params) === 'recall' && { sure: sure(clue) }), ...solve[clue] };
    });
    const found = brief.clues.map(({ clue }) => ({ type: 'web_search_result', url: `https://example.org/${slug(known.get(clue))}` }));
    const response = reply({ results });
    return params.tools
      ? { ...response, content: [{ type: 'text', text: 'Let me search.' }, { type: 'web_search_tool_result', content: found }, ...response.content] }
      : response;
  }
  return { ask, calls, writes: () => calls.filter(c => kind(c) === 'write'), solves: () => calls.filter(c => kind(c) === 'solve') };
}

module.exports = { fakeClaude, reply };
