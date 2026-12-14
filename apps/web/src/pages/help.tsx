import { Link } from '@tanstack/react-router';
import { helpFor } from '@/lib/help';
import { t } from '@/lib/i18n';
import { useSession } from '@/lib/session';

/** `/help`: how-to topics for the workspaces and pages this user can open. */
export function HelpPage(): React.JSX.Element {
  const sections = helpFor(useSession().permissions);
  return (
    <div className="grid max-w-3xl gap-6">
      <div>
        <h1 className="text-2xl font-semibold">{t('common:help.title')}</h1>
        <p className="text-muted-foreground">{t('common:help.intro')}</p>
      </div>
      {sections.map((section) => (
        <section key={section.workspace} aria-labelledby={`help-${section.workspace}`}>
          <h2 id={`help-${section.workspace}`} className="pb-2 text-lg font-semibold">
            {section.title()}
          </h2>
          <div className="grid gap-2">
            {section.topics.map((topic) => (
              <details key={topic.id} className="rounded-md border px-4 py-2">
                <summary className="cursor-pointer font-medium">{topic.title()}</summary>
                <p className="pt-2">{topic.body()}</p>
                {topic.to ? (
                  <Link to={topic.to} className="mt-2 inline-block underline">
                    {t('common:help.openPage')}
                  </Link>
                ) : null}
              </details>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
