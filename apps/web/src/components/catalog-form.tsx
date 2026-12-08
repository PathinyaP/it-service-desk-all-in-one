import { FORM_MAX_FILES, visibleFields, type FormField, type FormSchema } from '@itdesk/shared';
import { useQuery } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { UploadButton, useUploads } from '@/components/comment-thread';
import { FormError } from '@/components/form-error';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { catalogSystemsQuery, peopleQuery } from '@/lib/catalog';
import { t } from '@/lib/i18n';

// Renders a catalogue form (docs/05-ui-ux.md "Admin form builder"): the portal request page and
// the builder's live preview. Answers are checked with the shared `formAnswersSchema` on submit.

export type RawAnswers = Record<string, unknown>;

const control =
  'w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none';

export function CatalogForm({
  form,
  answers,
  errors,
  onChange,
}: {
  form: FormSchema;
  answers: RawAnswers;
  errors: Readonly<Record<string, string>>;
  onChange: (answers: RawAnswers) => void;
}) {
  return (
    <div className="grid gap-4">
      {visibleFields(form, answers).map((field) => (
        <FormFieldView
          key={field.key}
          field={field}
          value={answers[field.key]}
          error={errors[field.key]}
          onChange={(value) => {
            onChange({ ...answers, [field.key]: value });
          }}
        />
      ))}
    </div>
  );
}

function FormFieldView({
  field,
  value,
  error,
  onChange,
}: {
  field: FormField;
  value: unknown;
  error: string | undefined;
  onChange: (value: unknown) => void;
}) {
  const id = useId();
  if (field.type === 'section') {
    return <h2 className="mt-2 text-lg font-semibold">{field.label}</h2>;
  }
  if (field.type === 'info') {
    return (
      <p className="rounded-md bg-muted px-3 py-2 text-sm whitespace-pre-line">{field.label}</p>
    );
  }
  const describedBy = [field.help ? `${id}-help` : '', error ? `${id}-error` : '']
    .filter(Boolean)
    .join(' ');
  const aria = {
    id,
    'aria-invalid': error ? true : undefined,
    'aria-required': field.required || undefined,
    ...(describedBy ? { 'aria-describedby': describedBy } : {}),
  };
  const label = (
    <>
      {field.label}
      {field.required ? <span aria-hidden="true"> *</span> : null}
    </>
  );
  const text = typeof value === 'string' ? value : '';
  const list = Array.isArray(value) ? (value as string[]) : [];

  let input: React.JSX.Element;
  switch (field.type) {
    case 'textarea':
      input = (
        <textarea
          {...aria}
          rows={4}
          maxLength={5000}
          className={`${control} py-2`}
          value={text}
          onChange={(e) => {
            onChange(e.target.value);
          }}
        />
      );
      break;
    case 'number':
      input = (
        <Input
          {...aria}
          type="number"
          value={typeof value === 'number' ? String(value) : ''}
          onChange={(e) => {
            onChange(e.target.value === '' ? undefined : Number(e.target.value));
          }}
        />
      );
      break;
    case 'date':
      input = (
        <Input
          {...aria}
          type="date"
          value={text}
          onChange={(e) => {
            onChange(e.target.value);
          }}
        />
      );
      break;
    case 'select':
      input = (
        <select
          {...aria}
          className={`${control} h-9`}
          value={text}
          onChange={(e) => {
            onChange(e.target.value);
          }}
        >
          <option value="">{t('common:catalog.choose')}</option>
          {field.options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      );
      break;
    case 'multiselect':
      return (
        <fieldset className="grid gap-2" aria-describedby={describedBy || undefined}>
          <legend className="mb-1 text-sm font-medium">{label}</legend>
          {field.options.map((o) => (
            <label key={o.value} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="size-4 accent-primary"
                checked={list.includes(o.value)}
                onChange={(e) => {
                  onChange(
                    e.target.checked ? [...list, o.value] : list.filter((v) => v !== o.value),
                  );
                }}
              />
              {o.label}
            </label>
          ))}
          <Help id={id} help={field.help} error={error} />
        </fieldset>
      );
    case 'checkbox':
      return (
        <div className="grid gap-1">
          <div className="flex items-start gap-2">
            <input
              {...aria}
              type="checkbox"
              className="mt-0.5 size-4 accent-primary"
              checked={value === true}
              onChange={(e) => {
                onChange(e.target.checked);
              }}
            />
            <label htmlFor={id} className="text-sm leading-tight">
              {label}
            </label>
          </div>
          <Help id={id} help={field.help} error={error} />
        </div>
      );
    case 'user':
    case 'leaver':
      input = <PersonPicker inputId={id} aria={aria} value={text} onChange={onChange} />;
      break;
    case 'systems':
      return (
        <fieldset className="grid gap-3" aria-describedby={describedBy || undefined}>
          <legend className="mb-1 text-sm font-medium">{label}</legend>
          <SystemRoles value={list} onChange={onChange} />
          <Help id={id} help={field.help} error={error} />
        </fieldset>
      );
    case 'file':
      return (
        <div className="grid gap-2">
          <span className="text-sm font-medium">{label}</span>
          <FileAnswer onChange={onChange} />
          <Help id={id} help={field.help} error={error} />
        </div>
      );
    default:
      input = (
        <Input
          {...aria}
          maxLength={450}
          value={text}
          onChange={(e) => {
            onChange(e.target.value);
          }}
        />
      );
  }
  return (
    <div className="grid gap-2">
      <Label htmlFor={id}>{label}</Label>
      {input}
      <Help id={id} help={field.help} error={error} />
    </div>
  );
}

function Help({ id, help, error }: { id: string; help: string; error: string | undefined }) {
  return (
    <>
      {help ? (
        <p id={`${id}-help`} className="text-sm text-muted-foreground">
          {help}
        </p>
      ) : null}
      {error ? (
        <p id={`${id}-error`} className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </>
  );
}

/** Pick a colleague by name or email; the answer is their user id. */
function PersonPicker({
  inputId,
  aria,
  value,
  onChange,
}: {
  inputId: string;
  aria: Record<string, unknown>;
  value: string;
  onChange: (value: unknown) => void;
}) {
  const [term, setTerm] = useState('');
  const [name, setName] = useState('');
  const search = term.trim();
  const results = useQuery({ ...peopleQuery(search), enabled: search.length >= 2 });
  if (value) {
    return (
      <div className="flex h-9 items-center justify-between rounded-md border px-3 text-sm">
        <span>{name || value}</span>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-7"
          aria-label={t('admin:picker.clear')}
          onClick={() => {
            onChange(undefined);
          }}
        >
          <X aria-hidden="true" />
        </Button>
      </div>
    );
  }
  return (
    <>
      <Input
        {...aria}
        id={inputId}
        type="search"
        autoComplete="off"
        placeholder={t('admin:picker.search')}
        value={term}
        onChange={(e) => {
          setTerm(e.target.value);
        }}
      />
      {search.length >= 2 && results.data ? (
        <ul className="grid max-h-56 overflow-y-auto rounded-md border">
          {results.data.length === 0 ? (
            <li className="px-3 py-2 text-sm text-muted-foreground">
              {t('admin:picker.noResults')}
            </li>
          ) : (
            results.data.map((person) => (
              <li key={person.id}>
                <button
                  type="button"
                  className="w-full px-3 py-2 text-left text-sm hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
                  onClick={() => {
                    setName(person.displayName);
                    setTerm('');
                    onChange(person.id);
                  }}
                >
                  {person.displayName}
                </button>
              </li>
            ))
          )}
        </ul>
      ) : null}
    </>
  );
}

/** Roles grouped by system (the system register); the answer is the ticked role ids. */
function SystemRoles({ value, onChange }: { value: string[]; onChange: (value: unknown) => void }) {
  const systems = useQuery(catalogSystemsQuery);
  if (systems.error) return <FormError error={systems.error} />;
  if (!systems.data) return <p role="status">{t('common:status.loading')}</p>;
  if (systems.data.length === 0) {
    return <p className="text-sm text-muted-foreground">{t('common:catalog.noSystems')}</p>;
  }
  return (
    <div className="grid gap-3">
      {systems.data.map((system) => (
        <div key={system.id} className="grid gap-1">
          <span className="text-sm font-medium">{system.name}</span>
          {system.roles.map((role) => (
            <label key={role.id} className="flex items-center gap-2 pl-4 text-sm">
              <input
                type="checkbox"
                className="size-4 accent-primary"
                checked={value.includes(role.id)}
                onChange={(e) => {
                  const next = e.target.checked
                    ? [...value, role.id]
                    : value.filter((v) => v !== role.id);
                  onChange(next.length > 0 ? next : undefined);
                }}
              />
              {role.name}
            </label>
          ))}
        </div>
      ))}
    </div>
  );
}

/** Uploads stay pending until the request is sent; the answer is their ids. */
function FileAnswer({ onChange }: { onChange: (value: unknown) => void }) {
  const uploads = useUploads();
  const ids = uploads.files.map((f) => f.id).join(',');
  useEffect(() => {
    onChange(ids ? ids.split(',') : undefined);
    // `onChange` is a new function each render; only the uploaded ids matter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids]);
  return (
    <>
      <UploadButton uploads={uploads} />
      {uploads.files.length > FORM_MAX_FILES ? (
        <p className="text-sm text-destructive">
          {t('common:catalog.tooManyFiles', { max: FORM_MAX_FILES })}
        </p>
      ) : null}
      <FormError error={uploads.error} />
    </>
  );
}
