import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateRequest } from './assessmentRequest.ts';

test('only Regenerate asks the API to replace the saved draft', () => {
  assert.deepEqual(generateRequest('regenerate'), { method: 'POST', body: { replace: true } });
  assert.deepEqual(generateRequest('first'), { method: 'POST' });
  assert.equal('body' in generateRequest('first'), false);
});
