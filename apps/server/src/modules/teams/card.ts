/** What a Teams post shows: title, text, facts and an "Open" button. */
export interface TeamsCard {
  title: string;
  text: string;
  facts: readonly (readonly [label: string, value: string])[];
  url: string;
  openLabel: string;
}

/** Teams rejects messages over 28 KB; long ticket text is cut well below that. */
const MAX_TEXT = 3000;
const MAX_TITLE = 300;

const cut = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;

/**
 * The webhook body: a `message` with one Adaptive Card attachment, the format Workflows "When a
 * Teams webhook request is received" flows post (Microsoft Learn, "Create incoming webhooks").
 * Version 1.4 is what Teams renders; Action.OpenUrl is allowed in webhook cards.
 */
export function adaptiveCardMessage(card: TeamsCard): object {
  return {
    type: 'message',
    attachments: [
      {
        contentType: 'application/vnd.microsoft.card.adaptive',
        contentUrl: null,
        content: {
          $schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
          type: 'AdaptiveCard',
          version: '1.4',
          body: [
            {
              type: 'TextBlock',
              text: cut(card.title, MAX_TITLE),
              weight: 'Bolder',
              size: 'Medium',
              wrap: true,
            },
            ...(card.text
              ? [{ type: 'TextBlock', text: cut(card.text, MAX_TEXT), wrap: true }]
              : []),
            {
              type: 'FactSet',
              facts: card.facts
                .filter(([, value]) => value !== '')
                .map(([title, value]) => ({ title, value: cut(value, MAX_TITLE) })),
            },
          ],
          actions: [{ type: 'Action.OpenUrl', title: card.openLabel, url: card.url }],
        },
      },
    ],
  };
}
