import type { Database } from './client.ts';
import { newId } from './ids.ts';

// Starter knowledge base (docs/03-data-model.md §6): ten published English articles. Admins edit
// or delete them freely; written only when the knowledge base is empty.

const STARTER: readonly { category: string; articles: readonly [string, string][] }[] = [
  {
    category: 'Accounts and sign-in',
    articles: [
      [
        'Reset your password',
        '<p>On the sign-in page choose <strong>Forgot password</strong>, enter your work email and follow the link in the email within one hour.</p><p>Use at least 12 characters. A short sentence is easier to remember than random symbols.</p>',
      ],
      [
        'Set up two-step sign-in (MFA)',
        '<ol><li>Install an authenticator app (Microsoft Authenticator, Google Authenticator or similar).</li><li>Open <strong>Profile → Two-step sign-in</strong> and scan the QR code.</li><li>Enter the six-digit code to finish, and keep the recovery codes somewhere safe.</li></ol>',
      ],
      [
        'Your account is locked',
        '<p>After several wrong passwords the account locks for a short time. Wait 15 minutes and try again, or reset your password. If it stays locked, report a problem.</p>',
      ],
    ],
  },
  {
    category: 'Network and remote access',
    articles: [
      [
        'Connect to the office Wi-Fi',
        '<p>Choose the staff network, sign in with your work email and password, and accept the certificate when asked. Guests use the guest network with the code at reception.</p>',
      ],
      [
        'Connect to the VPN',
        '<ol><li>Open the VPN client installed on your laptop.</li><li>Sign in with your work account and approve the MFA prompt.</li><li>Wait until the status shows <em>Connected</em> before opening office systems.</li></ol>',
      ],
      [
        'The internet is slow',
        '<p>Restart your laptop, move closer to the access point or use a cable. If colleagues near you have the same problem, report it with the time it started and your location.</p>',
      ],
    ],
  },
  {
    category: 'Devices and printing',
    articles: [
      [
        'Add an office printer',
        '<p>On Windows open <strong>Settings → Bluetooth &amp; devices → Printers &amp; scanners → Add device</strong> and choose the printer named on its label. On macOS use <strong>System Settings → Printers &amp; Scanners</strong>.</p>',
      ],
      [
        'Your laptop is running out of space',
        '<p>Empty the recycle bin, delete old downloads and move large files to your cloud drive. Do not delete folders you do not recognise; ask IT first.</p>',
      ],
      [
        'Set up email on your phone',
        '<p>Install the company email app from the app store, sign in with your work email and approve the MFA prompt. Allow the app to manage the device if asked.</p>',
      ],
      [
        'Lost or stolen device',
        '<p>Report it straight away, even outside office hours, so IT can lock it and protect company data. Change your password from another device.</p>',
      ],
    ],
  },
];

/** [categories, articles] created; nothing when the knowledge base already has articles. */
export async function seedKnowledgeBase(database: Database): Promise<[number, number]> {
  const db = database.client;
  if ((await db.kbArticle.count()) + (await db.kbCategory.count()) > 0) return [0, 0];
  const now = new Date();
  let articles = 0;
  for (const [c, group] of STARTER.entries()) {
    const categoryId = newId();
    await db.kbCategory.create({
      data: { id: categoryId, name: group.category, sortOrder: (c + 1) * 10 },
    });
    for (const [title, bodyHtml] of group.articles) {
      const id = newId();
      await db.kbArticle.create({
        data: {
          id,
          slug: id,
          categoryId,
          title,
          bodyHtml,
          status: 'PUBLISHED',
          audience: 'PUBLIC',
          publishedAt: now,
        },
      });
      await db.kbArticleVersion.create({
        data: { id: newId(), articleId: id, locale: 'en', version: 1, title, bodyHtml },
      });
      articles += 1;
    }
  }
  return [STARTER.length, articles];
}
