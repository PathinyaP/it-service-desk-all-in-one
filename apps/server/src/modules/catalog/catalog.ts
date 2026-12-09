import {
  formAnswersSchema,
  isFieldVisible,
  isInputField,
  localizeForm,
  ticketCreateSchema,
  type CatalogItem,
  type catalogItemInputSchema,
  type ContentTranslation,
  type contentTranslationInputSchema,
  type FormAnswers,
  type FormSchema,
  type ItemTranslation,
  type itemTranslationInputSchema,
  type CatalogSystem,
  type Person,
  type PortalCatalog,
  type PortalCatalogItemDetail,
  type Service,
  type serviceInputSchema,
} from '@itdesk/shared';
import type { z } from 'zod';
import {
  ConflictError,
  NotFoundError,
  UnknownReferenceError,
  ValidationError,
} from '../../core/errors.ts';
import { escapeHtml } from '../../core/i18n/email.ts';
import type { AuditActor, AuditService } from '../audit/service.ts';
import { changes } from '../org/service.ts';
import type { Principal } from '../rbac/principal.ts';
import type { CatalogOrigin } from '../tickets/service.ts';
import type { CatalogRepository } from './repo.ts';

type ServiceInput = z.infer<typeof serviceInputSchema>;
type ItemInput = z.infer<typeof catalogItemInputSchema>;
type TextInput = z.infer<typeof contentTranslationInputSchema>;
type ItemTextInput = z.infer<typeof itemTranslationInputSchema>;

/** The part of the ticket service a catalogue request needs. */
export interface TicketCreator {
  create(
    input: z.infer<typeof ticketCreateSchema>,
    principal: Principal,
    catalog: CatalogOrigin,
  ): Promise<{ id: string; number: string }>;
}

/** Starts the item's approval chain on a new request (approvals module). */
export interface ApprovalStarter {
  start(ticketId: string): Promise<void>;
}

/**
 * Service catalogue (FR-PRT-3): services and items with their forms and translations (admin,
 * audited), the portal view in the reader's language, and requests that become tickets.
 */
export class CatalogService {
  private readonly repo: CatalogRepository;
  private readonly audit: AuditService;
  private readonly tickets: TicketCreator;
  private readonly approvals: ApprovalStarter | null;
  private readonly locales: () => readonly string[];
  private readonly now: () => Date;

  constructor(options: {
    repo: CatalogRepository;
    audit: AuditService;
    tickets: TicketCreator;
    approvals?: ApprovalStarter;
    locales: () => readonly string[];
    now?: () => Date;
  }) {
    this.approvals = options.approvals ?? null;
    this.repo = options.repo;
    this.audit = options.audit;
    this.tickets = options.tickets;
    this.locales = options.locales;
    this.now = options.now ?? (() => new Date());
  }

  // --- services ---

  listServices(): Promise<Service[]> {
    return this.repo.listServices();
  }

  async createService(input: ServiceInput, actor: AuditActor): Promise<{ id: string }> {
    await this.checkService(input);
    const id = await this.repo.createService(input);
    await this.record(actor, 'servicedesk.service.created', 'Service', id, { ...input });
    return { id };
  }

  async updateService(id: string, input: ServiceInput, actor: AuditActor): Promise<void> {
    const before = await this.service(id);
    await this.checkService(input, id);
    await this.repo.updateService(id, input);
    await this.record(actor, 'servicedesk.service.updated', 'Service', id, changes(before, input));
  }

  async deleteService(id: string, actor: AuditActor): Promise<void> {
    const before = await this.service(id);
    if (await this.repo.serviceInUse(id)) {
      throw new ConflictError('in_use', 'Catalogue items or tickets use it; deactivate it instead');
    }
    await this.repo.deleteService(id, this.now());
    await this.record(actor, 'servicedesk.service.deleted', 'Service', id, { name: before.name });
  }

  async serviceTranslations(id: string): Promise<ContentTranslation[]> {
    await this.service(id);
    return this.repo.serviceTranslations(id);
  }

  async setServiceTranslation(id: string, locale: string, text: TextInput, actor: AuditActor) {
    await this.service(id);
    this.checkLocale(locale);
    await this.repo.setServiceTranslation(id, locale, text);
    await this.record(actor, 'servicedesk.service.translated', 'Service', id, { locale, ...text });
  }

  async deleteServiceTranslation(id: string, locale: string, actor: AuditActor): Promise<void> {
    await this.service(id);
    await this.repo.deleteServiceTranslation(id, locale);
    await this.record(actor, 'servicedesk.service.translated', 'Service', id, {
      locale,
      removed: true,
    });
  }

  // --- items ---

  listItems(): Promise<CatalogItem[]> {
    return this.repo.listItems();
  }

  async getItem(id: string): Promise<CatalogItem> {
    const item = await this.repo.findItem(id);
    if (!item) throw new NotFoundError();
    return item;
  }

  async createItem(input: ItemInput, actor: AuditActor): Promise<{ id: string }> {
    await this.checkItem(input);
    const id = await this.repo.createItem(input);
    await this.record(actor, 'servicedesk.catalogItem.created', 'CatalogItem', id, { ...input });
    return { id };
  }

  async updateItem(id: string, input: ItemInput, actor: AuditActor): Promise<void> {
    const before = await this.getItem(id);
    await this.checkItem(input);
    await this.repo.updateItem(id, input);
    await this.record(
      actor,
      'servicedesk.catalogItem.updated',
      'CatalogItem',
      id,
      changes(before, input),
    );
  }

  /** Soft delete: tickets keep pointing at the item. */
  async deleteItem(id: string, actor: AuditActor): Promise<void> {
    const before = await this.getItem(id);
    await this.repo.deleteItem(id, this.now());
    await this.record(actor, 'servicedesk.catalogItem.deleted', 'CatalogItem', id, {
      name: before.name,
    });
  }

  async itemTranslations(id: string): Promise<ItemTranslation[]> {
    await this.getItem(id);
    return this.repo.itemTranslations(id);
  }

  async setItemTranslation(id: string, locale: string, text: ItemTextInput, actor: AuditActor) {
    await this.getItem(id);
    this.checkLocale(locale);
    await this.repo.setItemTranslation(id, locale, text);
    await this.record(actor, 'servicedesk.catalogItem.translated', 'CatalogItem', id, {
      locale,
      name: text.name,
    });
  }

  async deleteItemTranslation(id: string, locale: string, actor: AuditActor): Promise<void> {
    await this.getItem(id);
    await this.repo.deleteItemTranslation(id, locale);
    await this.record(actor, 'servicedesk.catalogItem.translated', 'CatalogItem', id, {
      locale,
      removed: true,
    });
  }

  // --- portal ---

  /** Active items grouped by active service (service order), items without a service last. */
  async portalCatalog(locale?: string): Promise<PortalCatalog> {
    const { services, items } = await this.offered();
    const itemText = locale
      ? await this.repo.itemTranslationsIn(
          items.map((i) => i.id),
          locale,
        )
      : null;
    const serviceText = locale ? await this.repo.serviceTranslationsIn(locale) : null;
    const view = (item: CatalogItem) => {
      const text = itemText?.get(item.id);
      return {
        id: item.id,
        name: text?.name ?? item.name,
        description: text ? text.description : item.description,
        icon: item.icon,
      };
    };
    const groups: PortalCatalog = services.map((service) => {
      const text = serviceText?.get(service.id);
      return {
        service: {
          id: service.id,
          name: text?.get('name') ?? service.name,
          description: text?.get('description') ?? service.description,
        },
        items: items.filter((i) => i.serviceId === service.id).map(view),
      };
    });
    groups.push({ service: null, items: items.filter((i) => i.serviceId === null).map(view) });
    return groups.filter((group) => group.items.length > 0);
  }

  async portalItem(id: string, locale?: string): Promise<PortalCatalogItemDetail> {
    const item = await this.offeredItem(id);
    const text = locale ? (await this.repo.itemTranslationsIn([id], locale)).get(id) : undefined;
    return {
      id: item.id,
      name: text?.name ?? item.name,
      description: text ? text.description : item.description,
      icon: item.icon,
      form: localizeForm(item.form, text?.formLabels ?? null),
    };
  }

  findPeople(search: string): Promise<Person[]> {
    return this.repo.findPeople(search);
  }

  systemChoices(): Promise<CatalogSystem[]> {
    return this.repo.systemChoices();
  }

  /** Checks the answers against the item's form and raises a ticket routed to the item's team. */
  async request(
    id: string,
    raw: Record<string, unknown>,
    principal: Principal,
  ): Promise<{ id: string; number: string }> {
    const item = await this.offeredItem(id);
    const parsed = formAnswersSchema(item.form).safeParse(raw);
    if (!parsed.success) {
      throw new ValidationError(
        parsed.error.issues.map((issue) => ({
          path: ['answers', ...issue.path].join('.'),
          message: issue.message,
        })),
      );
    }
    const answers = parsed.data;
    const userKeys = item.form.fields.filter((f) => f.type === 'user' && f.key in answers);
    const people = await this.repo.activePeople(userKeys.map((f) => String(answers[f.key])));
    for (const field of userKeys) {
      if (!people.has(String(answers[field.key]))) {
        throw new UnknownReferenceError(`answers.${field.key}`);
      }
    }
    // A leaver may already be deactivated; any user on record will do.
    const leaverKeys = item.form.fields.filter((f) => f.type === 'leaver' && f.key in answers);
    const leavers = await this.repo.knownPeople(leaverKeys.map((f) => String(answers[f.key])));
    for (const field of leaverKeys) {
      if (!leavers.has(String(answers[field.key]))) {
        throw new UnknownReferenceError(`answers.${field.key}`);
      }
    }
    const roleKeys = item.form.fields.filter((f) => f.type === 'systems' && f.key in answers);
    const roleIds = (key: string) => answers[key] as string[];
    const roles = await this.repo.roleLabels(roleKeys.flatMap((f) => roleIds(f.key)));
    for (const field of roleKeys) {
      if (!roleIds(field.key).every((roleId) => roles.has(roleId))) {
        throw new UnknownReferenceError(`answers.${field.key}`);
      }
    }
    const files = item.form.fields.flatMap((f) =>
      f.type === 'file' ? ((answers[f.key] as string[] | undefined) ?? []) : [],
    );
    const ticket = await this.tickets.create(
      ticketCreateSchema.parse({
        type: item.ticketType,
        title: item.name,
        descriptionHtml: answersHtml(
          item.form,
          answers,
          new Map([...people, ...leavers, ...roles]),
        ),
        categoryId: item.categoryId,
        serviceId: item.serviceId,
        attachmentIds: files,
      }),
      principal,
      { catalogItemId: item.id, formAnswers: JSON.stringify(answers), teamId: item.defaultTeamId },
    );
    await this.approvals?.start(ticket.id);
    return ticket;
  }

  // --- helpers ---

  private async offered(): Promise<{ services: Service[]; items: CatalogItem[] }> {
    const [all, items] = await Promise.all([this.repo.listServices(), this.repo.listItems()]);
    const services = all.filter((s) => s.isActive);
    const active = new Set(services.map((s) => s.id));
    return {
      services,
      items: items.filter((i) => i.isActive && (i.serviceId === null || active.has(i.serviceId))),
    };
  }

  /** An item the portal shows; inactive ones (or ones of an inactive service) are 404. */
  private async offeredItem(id: string): Promise<CatalogItem> {
    const item = await this.repo.findItem(id);
    if (!item?.isActive) throw new NotFoundError();
    if (item.serviceId && !(await this.repo.findService(item.serviceId))?.isActive) {
      throw new NotFoundError();
    }
    return item;
  }

  private async service(id: string): Promise<Service> {
    const service = await this.repo.findService(id);
    if (!service) throw new NotFoundError();
    return service;
  }

  private async checkService(input: ServiceInput, self?: string): Promise<void> {
    const name = input.name.toLowerCase();
    const services = await this.repo.listServices();
    if (services.some((s) => s.id !== self && s.name.toLowerCase() === name)) {
      throw new ConflictError('name_taken', 'A service with this name exists');
    }
    if (input.ownerTeamId && !(await this.repo.activeTeamExists(input.ownerTeamId))) {
      throw new UnknownReferenceError('ownerTeamId');
    }
  }

  private async checkItem(input: ItemInput): Promise<void> {
    if (input.serviceId && !(await this.repo.findService(input.serviceId))) {
      throw new UnknownReferenceError('serviceId');
    }
    if (input.categoryId && !(await this.repo.categoryExists(input.categoryId))) {
      throw new UnknownReferenceError('categoryId');
    }
    if (input.defaultTeamId && !(await this.repo.activeTeamExists(input.defaultTeamId))) {
      throw new UnknownReferenceError('defaultTeamId');
    }
    if (input.approvalChainId && !(await this.repo.activeChainExists(input.approvalChainId))) {
      throw new UnknownReferenceError('approvalChainId');
    }
    if (input.costCategoryId && !(await this.repo.costCategoryExists(input.costCategoryId))) {
      throw new UnknownReferenceError('costCategoryId');
    }
  }

  private checkLocale(locale: string): void {
    if (!this.locales().includes(locale)) throw new UnknownReferenceError('locale');
  }

  private record(
    actor: AuditActor,
    action: string,
    entity: string,
    entityId: string,
    details: Record<string, unknown>,
  ): Promise<void> {
    return this.audit.record({
      action,
      actorId: actor.id,
      actorIp: actor.ip,
      entity,
      entityId,
      details,
    });
  }
}

/**
 * The answers as the ticket description, so agents read them without a special view. Labels as
 * written by the admin (not translated); the raw answers are kept in `Ticket.formAnswers`.
 * `names` holds user names and "System: Role" labels by id.
 */
export function answersHtml(
  form: FormSchema,
  answers: Readonly<FormAnswers>,
  names: ReadonlyMap<string, string>,
): string {
  const parts: string[] = [];
  for (const field of form.fields) {
    if (!isInputField(field) || field.type === 'file' || !isFieldVisible(field, answers)) continue;
    const answer = answers[field.key];
    if (answer === undefined) continue;
    const label = (value: string) => field.options.find((o) => o.value === value)?.label ?? value;
    const text =
      field.type === 'checkbox'
        ? answer === true
          ? '✓'
          : '✗'
        : field.type === 'user' || field.type === 'leaver'
          ? (names.get(String(answer)) ?? '')
          : field.type === 'systems' && Array.isArray(answer)
            ? answer.map((roleId) => names.get(roleId) ?? '').join('\n')
            : Array.isArray(answer)
              ? answer.map(label).join(', ')
              : label(String(answer));
    const value = escapeHtml(text).replace(/\r?\n/g, '<br>');
    parts.push(`<p><strong>${escapeHtml(field.label)}</strong><br>${value}</p>`);
  }
  return parts.join('');
}
