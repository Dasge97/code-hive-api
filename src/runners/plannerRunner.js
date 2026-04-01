const { spawnSync } = require('child_process');
const { env } = require('../config/env');

function extractTextParts(stdout) {
  const lines = stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  const texts = [];

  for (const line of lines) {
    try {
      const parsed = JSON.parse(line);
      const text = parsed && parsed.type === 'text' && parsed.part && parsed.part.text;
      if (typeof text === 'string' && text.trim()) {
        texts.push(text.trim());
      }
    } catch (error) {
      // Ignora lineas no JSON.
    }
  }

  return texts;
}

function extractJsonPayload(text) {
  const trimmed = text.trim();
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenceMatch ? fenceMatch[1].trim() : trimmed;
  const firstBrace = candidate.indexOf('{');
  const lastBrace = candidate.lastIndexOf('}');

  if (firstBrace === -1 || lastBrace === -1 || lastBrace <= firstBrace) {
    throw new Error('La respuesta del planner no contiene un objeto JSON valido.');
  }

  return JSON.parse(candidate.slice(firstBrace, lastBrace + 1));
}

function runPlannerPrompt(workspacePath, prompt) {
  const args = ['run', prompt, '--format', 'json'];
  const result = spawnSync(env.opencodeBin, args, {
    cwd: workspacePath,
    env: process.env,
    encoding: 'utf8',
    timeout: env.plannerTimeoutMs,
    stdio: ['ignore', 'pipe', 'pipe']
  });

  if (result.error) {
    throw result.error;
  }

  if (result.status !== 0) {
    const stderr = (result.stderr || '').trim();
    throw new Error(stderr || `OpenCode planner termino con codigo ${result.status}.`);
  }

  const texts = extractTextParts(result.stdout || '');
  if (texts.length === 0) {
    throw new Error('OpenCode planner no devolvio ningun bloque de texto parseable.');
  }

  const combined = texts.join('\n').trim();
  let payload = null;

  try {
    payload = extractJsonPayload(combined);
  } catch (error) {
    payload = null;
  }

  return {
    rawText: combined,
    payload
  };
}

module.exports = {
  runPlannerPrompt
};
