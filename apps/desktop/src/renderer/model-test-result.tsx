import { allModelChoices, isCodexModel, isLocalModel, type ModelAttempt } from '../../../../packages/protocol/src/models.ts';
import { Icon } from './design-system/components.tsx';

export function ModelTestResult({ attempt }: { attempt?: ModelAttempt }) {
  if (!attempt) return null;
  return <div className="model-test-output model-test-result" role="status"><p>{attempt.text || attempt.error || (typeof attempt.continuation?.refusal === 'string' ? attempt.continuation.refusal : attempt.status === 'running' ? 'Connecting...' : 'No text returned.')}</p>
    <small>{allModelChoices.find(choice => choice.id === attempt.model)?.name} {attempt.status}{attempt.error && attempt.text ? `: ${attempt.error}` : ''} {isLocalModel(attempt.model) ? 'No API fee' : isCodexModel(attempt.model) ? 'Subscription' : attempt.usage.cost === null ? 'Cost unknown' : `$${attempt.usage.cost.toFixed(6)}`}</small>
    {attempt.status === 'running' && <button className="text-button" onClick={() => void window.ada.cancelModel(attempt.id)}><Icon name="stop" />Stop</button>}
  </div>;
}
