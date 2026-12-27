// #24 (review round 3): held entries, data checks, one login per browser.
export default {
  'sync.held': '{n} waiting for permission',
  'sync.recovery': 'Checking data',
  'recovery.incomplete': 'The data on this device is being checked. Payments, month lock, stock issues, deliveries, corrections and edits of earlier entries wait until it is done. This needs internet.',
  'recovery.prices': 'Prices are being refreshed. Edits of entries with a price wait until it is done.',
  'recovery.blocked': 'This has to wait: the data on this device is being checked.',
  'recovery.held': 'Some entries will be sent when the owner allows it again. They are kept safe on this device.',
  'login.otherUnsent': 'Another login has unsent entries with prices on this device. That person must log in and send them first.',
  'session.switched': 'Someone else logged in or out in another tab of this browser. Log in again.',
  'join.blocked': 'Entries with prices on this device are not sent yet. Send them before joining another unit.',
  'sync.outdated': 'Update needed',
  'update.outdated': 'This version of the app is too old to sync. Your entries are safe on this device. Stay online and tap Update to load the new version.',
  'update.ready': 'A new version of the app is ready. Save what you are typing first, then tap Update.',
  'update.confirm': 'Reload the app now to load the new version? Anything on this screen that is not saved will be lost. Saved entries stay on this device.',
  'update.reload': 'Yes, reload',
  'update.action': 'Update',
} as Record<string, string>;
