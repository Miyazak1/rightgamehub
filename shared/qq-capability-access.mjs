export const QQ_PRIVATE_SCOPE = 'private';
export const QQ_GROUP_CAPABILITIES = Object.freeze(['conversation', 'github', 'banter', 'article-submissions']);
export const QQ_MAX_GROUP_RULES = 24;
export const isQQId = value => typeof value === 'string' && /^[1-9][0-9]{4,15}$/u.test(value)
  && Number.isSafeInteger(Number(value));

export function normalizeQQAccess(value, botId) {
  if (value === undefined) return undefined;
  const invalid = () => { throw Object.assign(new Error('QQ_CONTROL_INPUT'), { code: 'QQ_CONTROL_INPUT', statusCode: 400 }); };
  const exact = (item, keys) => item && Object.getPrototypeOf(item) === Object.prototype
    && Object.keys(item).length === keys.length && keys.every(key => Object.hasOwn(item, key));
  const users = list => {
    if (!Array.isArray(list) || list.length > 20 || new Set(list).size !== list.length
      || list.some(id => !isQQId(id) || id === botId)) invalid();
    return [...list].sort();
  };
  if (!exact(value, ['privateUsers', 'groups']) || !Array.isArray(value.groups) || value.groups.length > QQ_MAX_GROUP_RULES) invalid();
  const seen = new Set();
  const groups = value.groups.map(rule => {
    if (!exact(rule, ['capability', 'groupId', 'mode', 'users']) || !QQ_GROUP_CAPABILITIES.includes(rule.capability)
      || !isQQId(rule.groupId) || !['closed', 'selected', 'all'].includes(rule.mode)) invalid();
    const selected = users(rule.users);
    if ((rule.mode === 'selected') !== Boolean(selected.length)) invalid();
    const key = rule.capability + ':' + rule.groupId;
    if (seen.has(key)) invalid();
    seen.add(key);
    return { capability: rule.capability, groupId: rule.groupId, mode: rule.mode, users: selected };
  });
  return { privateUsers: users(value.privateUsers), groups };
}

export function allowsQQCapability(policy, capability, groupId, userId, legacySubmission) {
  if (!policy?.enabled || !isQQId(userId) || userId === policy.botId || !QQ_GROUP_CAPABILITIES.includes(capability)) return false;
  if (capability === 'article-submissions' && policy.articleIntakePaused === true) return false;
  if (groupId === QQ_PRIVATE_SCOPE) return policy.access?.privateUsers.includes(userId) ?? false;
  if (!isQQId(groupId)) return false;
  const rule = policy.access?.groups.find(item => item.capability === capability && item.groupId === groupId);
  if (rule) return rule.mode === 'all' || (rule.mode === 'selected' && rule.users.includes(userId));
  if (capability === 'article-submissions') {
    return legacySubmission?.groupId === groupId && (!legacySubmission.users.size || legacySubmission.users.has(userId));
  }
  return groupId === policy.groupId && policy.allowedUsers.includes(userId);
}

export const qqRowAllowed = (policy, row) => allowsQQCapability(policy, row.capability ?? 'conversation',
  row.origin_group_id ?? policy.groupId, row.user_id);
