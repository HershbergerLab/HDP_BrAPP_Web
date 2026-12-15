import { useCallback, useState } from 'react';
import { useApp } from '../../state/AppState.jsx';

/**
 * Shared run/result state for an analysis tool. Results are stored in app
 * state so they survive switching between tools.
 */
export function useTool(toolKey, op) {
  const { state, dispatch, runAnalysis } = useApp();
  const stored = state.results[toolKey] || null;
  const [running, setRunning] = useState(false);
  const [error, setError] = useState(null);

  const run = useCallback(
    async (params) => {
      setRunning(true);
      setError(null);
      try {
        const output = await runAnalysis(op, params);
        dispatch({ type: 'result', tool: toolKey, payload: { params, output } });
        return output;
      } catch (err) {
        setError(err.message);
        return null;
      } finally {
        setRunning(false);
      }
    },
    [dispatch, runAnalysis, toolKey, op],
  );

  return {
    result: stored,
    output: stored?.output ?? null,
    params: stored?.params ?? null,
    stale: !!stored && stored.qcVersion !== state.qc.version,
    running,
    error,
    run,
  };
}
