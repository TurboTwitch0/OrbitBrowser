// Cross the API boundary with a small set of reason codes. Never surface
// a provider's raw exception, which can contain the query or a signed URL.
const guidance = {
  'privacy-disabled': 'Online search is off in Privacy Center. Use a saved reading or turn online search back on.',
  offline: 'You’re offline. Reconnect to search public sources or open a saved reading.',
  network: 'Couldn’t reach the reference service. Check your connection and try again.',
  timeout: 'The reference service took too long. Try again in a moment.',
  'rate-limit': 'Too many searches at once. Wait a moment before trying again.',
  'invalid-query': 'Use a plain-text topic of 200 characters or fewer.',
  'invalid-response': 'The reference service returned unreadable results. Try again later.',
  'response-too-large': 'The reference results were too large. Try a more specific topic.',
  interrupted: 'The connection ended before the search finished. Try again to check for more sources.',
  restricted: 'Public search is restricted here. Open Orbit directly or use a saved reading.',
  'search-unavailable': 'The reference service is unavailable. Try again later or open a saved reading.',
};

export function referenceIssue(error) {
  const status = error?.status;
  let code = error?.reason === 'privacy-disabled' ? 'privacy-disabled' : error?.code;
  if (status === 429) code = 'rate-limit';
  else if (status === 401 || status === 403 || status === 451) code = 'restricted';
  else if (status === 400 || status === 415) code = 'invalid-query';
  else if ([408, 504].includes(status) || error?.name === 'TimeoutError') code = 'timeout';
  else if (error?.name === 'SyntaxError') code = 'invalid-response';
  else if (error?.name === 'TypeError' && !code) code = 'network';
  if (!Object.hasOwn(guidance, code)) code = 'search-unavailable';
  return { code, message: guidance[code] };
}

export function referenceError(code) {
  const issue = referenceIssue({ code });
  return Object.assign(new Error(issue.message), { code: issue.code });
}
