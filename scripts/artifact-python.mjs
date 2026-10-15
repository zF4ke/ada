// Interpreter discovery runs only during explicit dependency setup.
export const artifactPythonPolicy = { minimumMinor: 10, preferredVersion: '3.13' };
export async function resolveArtifactPython(run, configured, platform = process.platform) {
  const candidates = configured ? [[configured, []]] : platform === 'win32'
    ? [['py', ['-3']], ['python', []], ['python3', []]] : [['python3', []], ['python', []]];
  for (const [command, prefix] of candidates) {
    try {
      const { stdout } = await run(command, [...prefix, '-c', 'import json,sys; print(json.dumps({"executable":sys.executable,"version":list(sys.version_info[:2])}))'], { windowsHide: true });
      const value = JSON.parse(stdout);
      if (typeof value.executable === 'string' && value.version?.[0] === 3 && value.version[1] >= artifactPythonPolicy.minimumMinor) return value.executable;
    } catch { /* A missing command or unsuitable interpreter lets the next candidate be checked. */ }
  }
  if (configured) throw new Error(`The configured artifact Python must be Python 3.${artifactPythonPolicy.minimumMinor} or newer. Check --python or ADA_ARTIFACT_PYTHON.`);
  return null;
}
