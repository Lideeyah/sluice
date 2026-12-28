// Tells someone on the wrong version of Node what to install. It runs before
// any package is installed, so it reads the range itself, and understands only
// the forms package.json uses: ^1.2.3 and >=1.2.3, joined by ||.

/** @param {string} text */
function numbers(text) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)/.exec(text);
  if (!match) throw new Error(`${text} is not a version`);
  return match.slice(1).map(Number);
}

/**
 * The message to print if this version of Node will not work, or null if it will.
 *
 * @param {string} version such as v24.13.0
 * @param {string} range the `engines.node` value from package.json
 * @param {number} tested the `testedNodeVersion` value from package.json, which is the one to recommend
 * @returns {string | null}
 */
export function nodeVersionProblem(version, range, tested) {
  const [major = 0, minor = 0, patch = 0] = numbers(version);
  const allowed = range.split("||").map((part) => {
    const match = /^(\^|>=)(\d+\.\d+\.\d+)$/.exec(part.trim());
    if (!match) throw new Error(`${part.trim()} is not a form of version range this understands`);
    const [from = 0, fromMinor = 0, fromPatch = 0] = numbers(match[2] ?? "");
    return { open: match[1] === ">=", from, fromMinor, fromPatch };
  });

  const works = allowed.some(({ open, from, fromMinor, fromPatch }) => {
    if (major !== from) return open && major > from;
    return minor > fromMinor || (minor === fromMinor && patch >= fromPatch);
  });
  if (works) return null;

  return `You are running Node ${major}.${minor}.${patch}, which will not work with Sluice. Install Node ${tested}, then run the same command again.`;
}
