import { client, rpc } from './client.js';
import { AppError, toAppError } from '../lib/errors.js';

export const api = {
  me: () => rpc('get_me'),
  reference: () => rpc('get_reference'),
  updateProfile: (p) => rpc('update_profile', { p }),
  saveEdition: (p) => rpc('save_edition', { p }),
  archiveEdition: (id) => rpc('archive_edition', { p_id: id }),
  exportAccount: () => rpc('export_account'),
  accountDeletion: () => rpc('get_account_deletion'),
  deleteAccount: (username) => rpc('delete_account', { p_username: username }),
  acceptDocuments: (versions) => rpc('accept_documents', { p: versions }),
  setConsent: (kind, granted, version) => rpc('set_consent', { p_kind: kind, p_granted: granted, p_version: version }),
  privacy: () => rpc('get_privacy'),
  submitPrivacyRequest: (kind, message) => rpc('submit_privacy_request', { p_kind: kind, p_message: message }),
  unsubscribe: (token) => rpc('unsubscribe', { p_token: token }),
  saveGoals: (p) => rpc('save_goals', { p }),

  dashboard: () => rpc('get_dashboard'),
  calendar: (month) => rpc('get_calendar', { p_month: month }),
  statistics: (days) => rpc('get_statistics', { p_days: days }),
  achievements: () => rpc('get_achievements'),

  /** filters: { p_day, p_from, p_to, p_book, p_status } */
  readings: (limit, offset = 0, filters = {}) => rpc('list_readings', { p_limit: limit, p_offset: offset, ...filters }),
  reading: (id) => rpc('get_reading', { p_id: id }),
  registerReading: (p) => rpc('register_reading', { p }),
  updateReading: (id, p) => rpc('update_reading', { p_id: id, p }),
  deleteReading: (id) => rpc('delete_reading', { p_id: id }),

  communities: () => rpc('get_communities'),
  discover: (query) => rpc('discover_communities', { p_query: query }),
  community: (id) => rpc('get_community', { p_id: id }),
  communityRanking: (id, period) => rpc('get_community_ranking', { p_id: id, p_period: period }),
  createCommunity: (p) => rpc('create_community', { p }),
  updateCommunity: (id, p) => rpc('update_community', { p_id: id, p }),
  deleteCommunity: (id) => rpc('delete_community', { p_id: id }),
  newInviteCode: (id) => rpc('regenerate_invite_code', { p_id: id }),
  joinByCode: (code) => rpc('join_community_by_code', { p_code: code }),
  joinPublic: (id) => rpc('join_public_community', { p_id: id }),
  leaveCommunity: (id) => rpc('leave_community', { p_id: id }),
  removeMember: (id, user) => rpc('remove_member', { p_id: id, p_user: user }),
  banMember: (id, user) => rpc('ban_member', { p_id: id, p_user: user }),
  liftRestriction: (id, user) => rpc('lift_restriction', { p_id: id, p_user: user }),
  communityAccess: (id) => rpc('get_community_access', { p_id: id }),
  revokeCommunityInvite: (invitation) => rpc('revoke_community_invitation', { p_id: invitation }),
  setVisibility: (id, visibility) => rpc('set_community_visibility', { p_id: id, p_visibility: visibility, p_confirm: true }),
  transferOwnership: (id, user) => rpc('transfer_ownership', { p_id: id, p_user: user }),
  setRole: (id, user, role) => rpc('set_member_role', { p_id: id, p_user: user, p_role: role }),
  inviteToCommunity: (id, username) => rpc('invite_to_community', { p_id: id, p_username: username }),
  respondCommunityInvite: (id, accept) => rpc('respond_community_invitation', { p_id: id, p_accept: accept }),
  createChallenge: (community, p) => rpc('create_challenge', { p_community: community, p }),
  joinChallenge: (id) => rpc('join_challenge', { p_id: id }),
  deleteChallenge: (id) => rpc('delete_challenge', { p_id: id }),

  friends: () => rpc('get_friends'),
  friendRanking: (period) => rpc('get_friend_ranking', { p_period: period }),
  sendFriendRequest: (username) => rpc('send_friend_request', { p_username: username }),
  respondFriendRequest: (id, accept) => rpc('respond_friend_request', { p_id: id, p_accept: accept }),
  removeFriend: (id) => rpc('remove_friend', { p_id: id }),
  memberCard: (user) => rpc('get_member_card', { p_user: user }),

  searchUsers: (query) => rpc('search_users', { p_query: query }),
  blockUser: (user) => rpc('block_user', { p_user: user }),
  unblockUser: (user) => rpc('unblock_user', { p_user: user }),
  blockedUsers: () => rpc('get_blocked_users'),
  report: (p) => rpc('submit_report', { p }),

  notifications: () => rpc('get_notifications'),
  markNotificationsRead: (id = null) => rpc('mark_notifications_read', { p_id: id }),
  syncNotifications: () => rpc('sync_notifications'),
};

// ------------------------------------------------------------------- imagens
export const imageUrl = (path) => (path ? client.storage.from('images').getPublicUrl(path).data.publicUrl : null);

/** Recorta em quadrado e reduz no navegador (o que também remove EXIF e localização). */
async function squareWebp(file, size = 512) {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) throw new AppError('image_type');
  const bitmap = await createImageBitmap(file).catch(() => { throw new AppError('image_type'); });
  const side = Math.min(bitmap.width, bitmap.height);
  const canvas = Object.assign(document.createElement('canvas'), { width: size, height: size });
  canvas.getContext('2d').drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, size, size);
  const blob = await new Promise((resolve) => { canvas.toBlob(resolve, 'image/webp', 0.86); });
  if (!blob) throw new AppError('image_type');
  return blob;
}
export async function uploadImage(userId, file) {
  const blob = await squareWebp(file);
  const path = `${userId}/${crypto.randomUUID()}.${blob.type === 'image/webp' ? 'webp' : 'png'}`;
  const { error } = await client.storage.from('images').upload(path, blob, { contentType: blob.type });
  if (error) throw toAppError(error);
  return path;
}
/** Apaga a pasta inteira da pessoa, inclusive envios antigos que ficaram sem uso. */
export async function removeAllImages(userId) {
  const bucket = client.storage.from('images');
  for (;;) {
    const { data, error } = await bucket.list(userId, { limit: 100 });
    if (error) throw toAppError(error);
    if (!data.length) return;
    const removed = await bucket.remove(data.map((f) => `${userId}/${f.name}`));
    if (removed.error) throw toAppError(removed.error);
    if (!removed.data.length) throw new AppError('images_remaining');
  }
}
export const removeImage = (path) => client.storage.from('images').remove([path]).catch(() => {});
