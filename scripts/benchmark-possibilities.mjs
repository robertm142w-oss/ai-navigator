import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const tokenBudgets = [500, 1000, 1500];

export const questions = [
    'What shape is flat?',
    'Someone says, “Oh, look at that circle. Why is it flat?” Which shape do they mean, and why is it flat?',
    'Someone says, “Look at the circle and the triangle. Why is it flat?” Which shape do they mean?',
    'Someone says, “Look at the circle and the triangle. Why is the triangle flat?” Which shape do they mean, and why is it flat?',
    'What is the only flat shape?',
    'What flat polygon has exactly three sides?',
    'Can a square have exactly three sides in ordinary plane geometry?'
];

export async function exploreAndCheck(question, generate, tokensPerPass) {
    const possibilities = [];
    for (let pass = 0; pass < 2; pass++) {
        possibilities.push(await generate([
            {role: 'system', content: 'Explore plausible interpretations and examples. Use the surrounding words to resolve references when they identify a specific possibility. If multiple references still fit, identify the missing clue. Look for a counterexample or contradiction. Treat earlier notes as hypotheses to check. For each avenue you can rule out, name the avenue, the specific evidence or contradiction that rules it out, and the assumptions under which the reason holds. Keep avenues that merely lack evidence separate.'},
            {role: 'user', content: JSON.stringify({question, earlierNotes: possibilities})}
        ], tokensPerPass));
    }

    const answer = await generate([
        {role: 'system', content: 'This is your final check. Review the strongest possibilities once more, including any counterexample or contradiction. State your answer, then briefly explain the definition, evidence, or counterexample that supports it. Name any assumption that changes the conclusion. If there is no unique answer, explain why using examples or the missing condition. Say that an answer is impossible only if you can show a contradiction or equivalent proof. If the reviewed evidence is insufficient, state that this trial ended at its exploration limit, identify what is still missing, and give the next useful question or check. Running out of attempts is not evidence that there is no answer. After the answer, add a brief section labeled Ruled out if a possibility was rejected. Record the possibility, the evidence that rules it out, and when that reason applies. Omit unverified exclusions.'},
        {role: 'user', content: JSON.stringify({question, earlierNotes: possibilities})}
    ], tokensPerPass);

    return {question, possibilities, answer};
}

export async function* benchmarkBudgets(generate) {
    for (const tokensPerPass of tokenBudgets) {
        for (const question of questions) {
            const start = performance.now();
            const baseline = await generate([{role: 'user', content: question}], tokensPerPass);
            const boundedStart = performance.now();
            const result = await exploreAndCheck(question, generate, tokensPerPass);
            yield {
                ...result, tokensPerPass, baseline,
                baselineMs: Math.round(boundedStart - start),
                boundedMs: Math.round(performance.now() - boundedStart)
            };
        }
    }
}

async function main() {
    const [dependencyDir, modelDir, modelId = 'onnx-community/Qwen2.5-0.5B-Instruct', dtype = 'q4'] = process.argv.slice(2);
    if (!dependencyDir || !modelDir) {
        console.error('Usage: node scripts/benchmark-possibilities.mjs <Transformers.js project> <local model root> [model id] [dtype]');
        process.exitCode = 2;
        return;
    }
    const require = createRequire(resolve(dependencyDir, 'package.json'));
    const {env, pipeline} = require('@huggingface/transformers');
    env.allowLocalModels = true;
    env.allowRemoteModels = false;
    env.localModelPath = resolve(modelDir) + '/';
    const model = await pipeline('text-generation', modelId, {device: 'cpu', dtype});
    const generate = async (messages, tokens) => {
        const [result] = await model(messages, {do_sample: false, max_new_tokens: tokens});
        const reply = result.generated_text.at(-1)?.content?.trim();
        if (!reply) throw new Error('Model returned an empty response.');
        return reply;
    };
    for await (const result of benchmarkBudgets(generate)) {
        console.log(JSON.stringify(result));
    }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
