import type { ToolSchema } from '../models/request.ts';

const tool = (name: string, description: string, properties: Record<string, unknown>, required = Object.keys(properties)): ToolSchema => ({ type: 'function', function: {
  name, description, parameters: { type: 'object', additionalProperties: false, properties, required },
} });
export const screenTools = [
  tool('observe_shared_screen', 'Request a fresh image of the screen or window the owner is currently sharing. Returns a retained image for inspect_image, with scope and frame timing. Does not authorize mouse or keyboard actions. Fails if sharing stopped or a fresh frame is unavailable.', {}),
  tool('screen_observe', 'Capture the current foreground window rectangle in physical pixels. The owner must focus the intended application. Other windows covering it may appear in the image. Returns an exact retained image revision; use inspect_image to understand it. This is one capture, not continuous observation.', {}),
  tool('screen_act', 'Click or type in the unchanged foreground window from the latest screen observation, at most two minutes old. Click coordinates are relative to the captured image in physical pixels. Typing targets the currently focused control. Each action consumes the observation. Observe again to verify the outcome. Input acceptance is not task success.', {
    observation: { type: 'string', minLength: 1 }, action: { enum: ['click', 'type'] }, x: { type: 'integer', minimum: 0 }, y: { type: 'integer', minimum: 0 }, text: { type: 'string', maxLength: 1000 },
  }, ['observation', 'action']),
];
export const screenToolNames = new Set(screenTools.map(tool => tool.function.name));
