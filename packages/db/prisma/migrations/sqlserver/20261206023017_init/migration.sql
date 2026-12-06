BEGIN TRY

BEGIN TRAN;

-- CreateSchema
IF NOT EXISTS (SELECT * FROM sys.schemas WHERE name = N'dbo') EXEC sp_executesql N'CREATE SCHEMA [dbo];';

-- CreateTable
CREATE TABLE [dbo].[System] (
    [id] NVARCHAR(450) NOT NULL,
    [name] NVARCHAR(450) NOT NULL,
    [code] NVARCHAR(450) NOT NULL,
    [category] NVARCHAR(450) NOT NULL,
    [businessOwnerId] NVARCHAR(450),
    [technicalTeamId] NVARCHAR(450),
    [criticality] NVARCHAR(450) NOT NULL CONSTRAINT [System_criticality_df] DEFAULT 'MEDIUM',
    [dataClassification] NVARCHAR(450),
    [hosting] NVARCHAR(450),
    [authentication] NVARCHAR(450),
    [reviewFrequencyMonths] INT NOT NULL CONSTRAINT [System_reviewFrequencyMonths_df] DEFAULT 12,
    [privilegedReviewFrequencyMonths] INT NOT NULL CONSTRAINT [System_privilegedReviewFrequencyMonths_df] DEFAULT 6,
    [status] NVARCHAR(450) NOT NULL CONSTRAINT [System_status_df] DEFAULT 'ACTIVE',
    [notes] NVARCHAR(max),
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [System_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    [deletedAt] DATETIME2,
    CONSTRAINT [System_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [System_code_key] UNIQUE NONCLUSTERED ([code])
);

-- CreateTable
CREATE TABLE [dbo].[SystemRole] (
    [id] NVARCHAR(450) NOT NULL,
    [systemId] NVARCHAR(450) NOT NULL,
    [name] NVARCHAR(450) NOT NULL,
    [description] NVARCHAR(max),
    [isPrivileged] BIT NOT NULL CONSTRAINT [SystemRole_isPrivileged_df] DEFAULT 0,
    [riskLevel] NVARCHAR(450) NOT NULL CONSTRAINT [SystemRole_riskLevel_df] DEFAULT 'LOW',
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [SystemRole_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    [deletedAt] DATETIME2,
    CONSTRAINT [SystemRole_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[SystemAccount] (
    [id] NVARCHAR(450) NOT NULL,
    [systemId] NVARCHAR(450) NOT NULL,
    [accountName] NVARCHAR(450) NOT NULL,
    [type] NVARCHAR(450) NOT NULL,
    [userId] NVARCHAR(450),
    [ownerUserId] NVARCHAR(450),
    [status] NVARCHAR(450) NOT NULL CONSTRAINT [SystemAccount_status_df] DEFAULT 'ACTIVE',
    [lastLoginAt] DATETIME2,
    [expiresAt] DATETIME2,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [SystemAccount_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    [deletedAt] DATETIME2,
    CONSTRAINT [SystemAccount_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[AccessGrant] (
    [id] NVARCHAR(450) NOT NULL,
    [accountId] NVARCHAR(450) NOT NULL,
    [roleId] NVARCHAR(450) NOT NULL,
    [grantedAt] DATETIME2 NOT NULL,
    [grantedById] NVARCHAR(450),
    [requestTicketId] NVARCHAR(450),
    [validUntil] DATETIME2,
    [revokedAt] DATETIME2,
    [revokedById] NVARCHAR(450),
    [revokeTicketId] NVARCHAR(450),
    [reason] NVARCHAR(max),
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [AccessGrant_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [AccessGrant_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[AccessReviewCampaign] (
    [id] NVARCHAR(450) NOT NULL,
    [name] NVARCHAR(450) NOT NULL,
    [scope] NVARCHAR(max) NOT NULL,
    [reviewerRule] NVARCHAR(450) NOT NULL,
    [reviewerId] NVARCHAR(450),
    [startAt] DATETIME2 NOT NULL,
    [dueAt] DATETIME2 NOT NULL,
    [status] NVARCHAR(450) NOT NULL CONSTRAINT [AccessReviewCampaign_status_df] DEFAULT 'DRAFT',
    [reminders] NVARCHAR(max),
    [createdById] NVARCHAR(450),
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [AccessReviewCampaign_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    [closedAt] DATETIME2,
    CONSTRAINT [AccessReviewCampaign_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[AccessReviewItem] (
    [id] NVARCHAR(450) NOT NULL,
    [campaignId] NVARCHAR(450) NOT NULL,
    [grantId] NVARCHAR(450) NOT NULL,
    [userId] NVARCHAR(450),
    [systemId] NVARCHAR(450) NOT NULL,
    [roleId] NVARCHAR(450) NOT NULL,
    [accountName] NVARCHAR(450) NOT NULL,
    [reviewerId] NVARCHAR(450) NOT NULL,
    [decision] NVARCHAR(450),
    [comment] NVARCHAR(max),
    [decidedAt] DATETIME2,
    [followUpTicketId] NVARCHAR(450),
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [AccessReviewItem_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [AccessReviewItem_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[AccessImport] (
    [id] NVARCHAR(450) NOT NULL,
    [systemId] NVARCHAR(450) NOT NULL,
    [source] NVARCHAR(450) NOT NULL,
    [fileName] NVARCHAR(450),
    [importedById] NVARCHAR(450),
    [importedAt] DATETIME2 NOT NULL CONSTRAINT [AccessImport_importedAt_df] DEFAULT CURRENT_TIMESTAMP,
    [stats] NVARCHAR(max),
    [diff] NVARCHAR(max),
    [status] NVARCHAR(450) NOT NULL CONSTRAINT [AccessImport_status_df] DEFAULT 'DRY_RUN',
    CONSTRAINT [AccessImport_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[AccessException] (
    [id] NVARCHAR(450) NOT NULL,
    [systemId] NVARCHAR(450),
    [accountId] NVARCHAR(450),
    [grantId] NVARCHAR(450),
    [rule] NVARCHAR(450) NOT NULL,
    [reason] NVARCHAR(max) NOT NULL,
    [approvedById] NVARCHAR(450),
    [validUntil] DATETIME2,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [AccessException_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [revokedAt] DATETIME2,
    CONSTRAINT [AccessException_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[Category] (
    [id] NVARCHAR(450) NOT NULL,
    [parentId] NVARCHAR(450),
    [name] NVARCHAR(450) NOT NULL,
    [description] NVARCHAR(max),
    [icon] NVARCHAR(450),
    [defaultTeamId] NVARCHAR(450),
    [sortOrder] INT NOT NULL CONSTRAINT [Category_sortOrder_df] DEFAULT 0,
    [isActive] BIT NOT NULL CONSTRAINT [Category_isActive_df] DEFAULT 1,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [Category_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    [deletedAt] DATETIME2,
    CONSTRAINT [Category_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[Service] (
    [id] NVARCHAR(450) NOT NULL,
    [name] NVARCHAR(450) NOT NULL,
    [description] NVARCHAR(max),
    [ownerTeamId] NVARCHAR(450),
    [sortOrder] INT NOT NULL CONSTRAINT [Service_sortOrder_df] DEFAULT 0,
    [isActive] BIT NOT NULL CONSTRAINT [Service_isActive_df] DEFAULT 1,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [Service_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    [deletedAt] DATETIME2,
    CONSTRAINT [Service_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[CatalogItem] (
    [id] NVARCHAR(450) NOT NULL,
    [serviceId] NVARCHAR(450),
    [categoryId] NVARCHAR(450),
    [name] NVARCHAR(450) NOT NULL,
    [description] NVARCHAR(max),
    [icon] NVARCHAR(450),
    [ticketType] NVARCHAR(450) NOT NULL CONSTRAINT [CatalogItem_ticketType_df] DEFAULT 'SERVICE_REQUEST',
    [formSchema] NVARCHAR(max),
    [approvalChainId] NVARCHAR(450),
    [defaultTeamId] NVARCHAR(450),
    [sortOrder] INT NOT NULL CONSTRAINT [CatalogItem_sortOrder_df] DEFAULT 0,
    [isActive] BIT NOT NULL CONSTRAINT [CatalogItem_isActive_df] DEFAULT 1,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [CatalogItem_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    [deletedAt] DATETIME2,
    CONSTRAINT [CatalogItem_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[CatalogItemTranslation] (
    [id] NVARCHAR(450) NOT NULL,
    [catalogItemId] NVARCHAR(450) NOT NULL,
    [locale] NVARCHAR(450) NOT NULL,
    [name] NVARCHAR(450) NOT NULL,
    [description] NVARCHAR(max),
    [formLabels] NVARCHAR(max),
    CONSTRAINT [CatalogItemTranslation_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [CatalogItemTranslation_catalogItemId_locale_key] UNIQUE NONCLUSTERED ([catalogItemId],[locale])
);

-- CreateTable
CREATE TABLE [dbo].[ApprovalChain] (
    [id] NVARCHAR(450) NOT NULL,
    [name] NVARCHAR(450) NOT NULL,
    [description] NVARCHAR(max),
    [isActive] BIT NOT NULL CONSTRAINT [ApprovalChain_isActive_df] DEFAULT 1,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [ApprovalChain_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    [deletedAt] DATETIME2,
    CONSTRAINT [ApprovalChain_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[ApprovalStep] (
    [id] NVARCHAR(450) NOT NULL,
    [chainId] NVARCHAR(450) NOT NULL,
    [sortOrder] INT NOT NULL,
    [approverType] NVARCHAR(450) NOT NULL,
    [approverRef] NVARCHAR(450),
    [rule] NVARCHAR(450) NOT NULL CONSTRAINT [ApprovalStep_rule_df] DEFAULT 'ANY',
    CONSTRAINT [ApprovalStep_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[Approval] (
    [id] NVARCHAR(450) NOT NULL,
    [ticketId] NVARCHAR(450) NOT NULL,
    [chainId] NVARCHAR(450),
    [stepId] NVARCHAR(450),
    [stepOrder] INT NOT NULL,
    [approverId] NVARCHAR(450) NOT NULL,
    [status] NVARCHAR(450) NOT NULL CONSTRAINT [Approval_status_df] DEFAULT 'PENDING',
    [comment] NVARCHAR(max),
    [decidedAt] DATETIME2,
    [decidedVia] NVARCHAR(450),
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [Approval_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [Approval_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[User] (
    [id] NVARCHAR(450) NOT NULL,
    [email] NVARCHAR(450),
    [emailNormalized] NVARCHAR(450) NOT NULL,
    [username] NVARCHAR(450),
    [employeeId] NVARCHAR(450),
    [displayName] NVARCHAR(450) NOT NULL,
    [firstName] NVARCHAR(450),
    [lastName] NVARCHAR(450),
    [jobTitle] NVARCHAR(450),
    [phone] NVARCHAR(450),
    [locale] NVARCHAR(450) NOT NULL CONSTRAINT [User_locale_df] DEFAULT 'en',
    [timeZone] NVARCHAR(450) NOT NULL CONSTRAINT [User_timeZone_df] DEFAULT 'Asia/Bangkok',
    [passwordHash] NVARCHAR(450),
    [isActive] BIT NOT NULL CONSTRAINT [User_isActive_df] DEFAULT 1,
    [isVip] BIT NOT NULL CONSTRAINT [User_isVip_df] DEFAULT 0,
    [departmentId] NVARCHAR(450),
    [locationId] NVARCHAR(450),
    [managerId] NVARCHAR(450),
    [lastLoginAt] DATETIME2,
    [failedLogins] INT NOT NULL CONSTRAINT [User_failedLogins_df] DEFAULT 0,
    [lockedUntil] DATETIME2,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [User_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    [deletedAt] DATETIME2,
    CONSTRAINT [User_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [User_emailNormalized_key] UNIQUE NONCLUSTERED ([emailNormalized])
);

-- CreateTable
CREATE TABLE [dbo].[Session] (
    [id] NVARCHAR(450) NOT NULL,
    [userId] NVARCHAR(450) NOT NULL,
    [tokenHash] NVARCHAR(450) NOT NULL,
    [mfaVerified] BIT NOT NULL CONSTRAINT [Session_mfaVerified_df] DEFAULT 0,
    [rememberMe] BIT NOT NULL CONSTRAINT [Session_rememberMe_df] DEFAULT 0,
    [ip] NVARCHAR(450),
    [userAgent] NVARCHAR(450),
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [Session_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [lastSeenAt] DATETIME2 NOT NULL CONSTRAINT [Session_lastSeenAt_df] DEFAULT CURRENT_TIMESTAMP,
    [expiresAt] DATETIME2 NOT NULL,
    [revokedAt] DATETIME2,
    CONSTRAINT [Session_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [Session_tokenHash_key] UNIQUE NONCLUSTERED ([tokenHash])
);

-- CreateTable
CREATE TABLE [dbo].[MfaSecret] (
    [id] NVARCHAR(450) NOT NULL,
    [userId] NVARCHAR(450) NOT NULL,
    [secretEncrypted] NVARCHAR(450) NOT NULL,
    [confirmedAt] DATETIME2,
    [disabledAt] DATETIME2,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [MfaSecret_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [MfaSecret_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[MfaRecoveryCode] (
    [id] NVARCHAR(450) NOT NULL,
    [userId] NVARCHAR(450) NOT NULL,
    [codeHash] NVARCHAR(450) NOT NULL,
    [usedAt] DATETIME2,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [MfaRecoveryCode_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [MfaRecoveryCode_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[PasswordResetToken] (
    [id] NVARCHAR(450) NOT NULL,
    [userId] NVARCHAR(450) NOT NULL,
    [tokenHash] NVARCHAR(450) NOT NULL,
    [expiresAt] DATETIME2 NOT NULL,
    [usedAt] DATETIME2,
    [ip] NVARCHAR(450),
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [PasswordResetToken_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [PasswordResetToken_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [PasswordResetToken_tokenHash_key] UNIQUE NONCLUSTERED ([tokenHash])
);

-- CreateTable
CREATE TABLE [dbo].[ApiToken] (
    [id] NVARCHAR(450) NOT NULL,
    [userId] NVARCHAR(450) NOT NULL,
    [name] NVARCHAR(450) NOT NULL,
    [prefix] NVARCHAR(450) NOT NULL,
    [tokenHash] NVARCHAR(450) NOT NULL,
    [scopes] NVARCHAR(max) NOT NULL,
    [expiresAt] DATETIME2,
    [lastUsedAt] DATETIME2,
    [revokedAt] DATETIME2,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [ApiToken_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [ApiToken_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [ApiToken_tokenHash_key] UNIQUE NONCLUSTERED ([tokenHash])
);

-- CreateTable
CREATE TABLE [dbo].[UserPreference] (
    [id] NVARCHAR(450) NOT NULL,
    [userId] NVARCHAR(450) NOT NULL,
    [key] NVARCHAR(450) NOT NULL,
    [value] NVARCHAR(max) NOT NULL,
    [updatedAt] DATETIME2 NOT NULL,
    CONSTRAINT [UserPreference_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [UserPreference_userId_key_key] UNIQUE NONCLUSTERED ([userId],[key])
);

-- CreateTable
CREATE TABLE [dbo].[NotificationTemplate] (
    [id] NVARCHAR(450) NOT NULL,
    [event] NVARCHAR(450) NOT NULL,
    [channel] NVARCHAR(450) NOT NULL,
    [locale] NVARCHAR(450) NOT NULL,
    [subject] NVARCHAR(450),
    [bodyHtml] NVARCHAR(max) NOT NULL,
    [isActive] BIT NOT NULL CONSTRAINT [NotificationTemplate_isActive_df] DEFAULT 1,
    [updatedAt] DATETIME2 NOT NULL,
    [updatedBy] NVARCHAR(450),
    CONSTRAINT [NotificationTemplate_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [NotificationTemplate_event_channel_locale_key] UNIQUE NONCLUSTERED ([event],[channel],[locale])
);

-- CreateTable
CREATE TABLE [dbo].[NotificationRule] (
    [id] NVARCHAR(450) NOT NULL,
    [name] NVARCHAR(450) NOT NULL,
    [event] NVARCHAR(450) NOT NULL,
    [recipientType] NVARCHAR(450) NOT NULL,
    [recipientRef] NVARCHAR(450),
    [channel] NVARCHAR(450) NOT NULL,
    [conditions] NVARCHAR(max),
    [isActive] BIT NOT NULL CONSTRAINT [NotificationRule_isActive_df] DEFAULT 1,
    [sortOrder] INT NOT NULL CONSTRAINT [NotificationRule_sortOrder_df] DEFAULT 0,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [NotificationRule_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    [deletedAt] DATETIME2,
    CONSTRAINT [NotificationRule_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[Notification] (
    [id] NVARCHAR(450) NOT NULL,
    [userId] NVARCHAR(450) NOT NULL,
    [kind] NVARCHAR(450) NOT NULL,
    [title] NVARCHAR(450) NOT NULL,
    [body] NVARCHAR(max),
    [link] NVARCHAR(450),
    [entity] NVARCHAR(450),
    [entityId] NVARCHAR(450),
    [readAt] DATETIME2,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [Notification_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [Notification_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[DeliveryLog] (
    [id] NVARCHAR(450) NOT NULL,
    [channel] NVARCHAR(450) NOT NULL,
    [recipient] NVARCHAR(450) NOT NULL,
    [event] NVARCHAR(450),
    [templateId] NVARCHAR(450),
    [notificationId] NVARCHAR(450),
    [status] NVARCHAR(450) NOT NULL,
    [attempts] INT NOT NULL CONSTRAINT [DeliveryLog_attempts_df] DEFAULT 0,
    [providerMessageId] NVARCHAR(450),
    [error] NVARCHAR(max),
    [sentAt] DATETIME2,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [DeliveryLog_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [DeliveryLog_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[ChannelConfig] (
    [id] NVARCHAR(450) NOT NULL,
    [kind] NVARCHAR(450) NOT NULL,
    [name] NVARCHAR(450) NOT NULL,
    [direction] NVARCHAR(450) NOT NULL,
    [isEnabled] BIT NOT NULL CONSTRAINT [ChannelConfig_isEnabled_df] DEFAULT 0,
    [config] NVARCHAR(max) NOT NULL,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [ChannelConfig_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    [deletedAt] DATETIME2,
    CONSTRAINT [ChannelConfig_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[InboundMessage] (
    [id] NVARCHAR(450) NOT NULL,
    [channelConfigId] NVARCHAR(450) NOT NULL,
    [externalId] NVARCHAR(450) NOT NULL,
    [threadKey] NVARCHAR(450),
    [fromAddress] NVARCHAR(450) NOT NULL,
    [subject] NVARCHAR(max),
    [rawRef] NVARCHAR(450),
    [status] NVARCHAR(450) NOT NULL CONSTRAINT [InboundMessage_status_df] DEFAULT 'RECEIVED',
    [ticketId] NVARCHAR(450),
    [error] NVARCHAR(max),
    [receivedAt] DATETIME2 NOT NULL,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [InboundMessage_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [InboundMessage_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [InboundMessage_channelConfigId_externalId_key] UNIQUE NONCLUSTERED ([channelConfigId],[externalId])
);

-- CreateTable
CREATE TABLE [dbo].[AutomationRule] (
    [id] NVARCHAR(450) NOT NULL,
    [name] NVARCHAR(450) NOT NULL,
    [trigger] NVARCHAR(450) NOT NULL,
    [conditions] NVARCHAR(max) NOT NULL,
    [actions] NVARCHAR(max) NOT NULL,
    [isActive] BIT NOT NULL CONSTRAINT [AutomationRule_isActive_df] DEFAULT 1,
    [sortOrder] INT NOT NULL CONSTRAINT [AutomationRule_sortOrder_df] DEFAULT 0,
    [createdById] NVARCHAR(450),
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [AutomationRule_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    [deletedAt] DATETIME2,
    CONSTRAINT [AutomationRule_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[AutomationRun] (
    [id] NVARCHAR(450) NOT NULL,
    [ruleId] NVARCHAR(450) NOT NULL,
    [trigger] NVARCHAR(450) NOT NULL,
    [entity] NVARCHAR(450),
    [entityId] NVARCHAR(450),
    [status] NVARCHAR(450) NOT NULL,
    [log] NVARCHAR(max),
    [startedAt] DATETIME2 NOT NULL CONSTRAINT [AutomationRun_startedAt_df] DEFAULT CURRENT_TIMESTAMP,
    [finishedAt] DATETIME2,
    CONSTRAINT [AutomationRun_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[Survey] (
    [id] NVARCHAR(450) NOT NULL,
    [ticketId] NVARCHAR(450) NOT NULL,
    [requesterId] NVARCHAR(450) NOT NULL,
    [rating] INT,
    [comment] NVARCHAR(max),
    [sentAt] DATETIME2 NOT NULL CONSTRAINT [Survey_sentAt_df] DEFAULT CURRENT_TIMESTAMP,
    [respondedAt] DATETIME2,
    CONSTRAINT [Survey_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [Survey_ticketId_key] UNIQUE NONCLUSTERED ([ticketId])
);

-- CreateTable
CREATE TABLE [dbo].[Setting] (
    [key] NVARCHAR(450) NOT NULL,
    [value] NVARCHAR(max) NOT NULL,
    [isSecret] BIT NOT NULL CONSTRAINT [Setting_isSecret_df] DEFAULT 0,
    [updatedAt] DATETIME2 NOT NULL,
    [updatedBy] NVARCHAR(450),
    CONSTRAINT [Setting_pkey] PRIMARY KEY CLUSTERED ([key])
);

-- CreateTable
CREATE TABLE [dbo].[AuditLog] (
    [id] NVARCHAR(450) NOT NULL,
    [at] DATETIME2 NOT NULL CONSTRAINT [AuditLog_at_df] DEFAULT CURRENT_TIMESTAMP,
    [actorId] NVARCHAR(450),
    [actorIp] NVARCHAR(450),
    [action] NVARCHAR(450) NOT NULL,
    [entity] NVARCHAR(450),
    [entityId] NVARCHAR(450),
    [details] NVARCHAR(max),
    CONSTRAINT [AuditLog_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[Attachment] (
    [id] NVARCHAR(450) NOT NULL,
    [entity] NVARCHAR(450) NOT NULL,
    [entityId] NVARCHAR(450) NOT NULL,
    [fileName] NVARCHAR(450) NOT NULL,
    [contentType] NVARCHAR(450) NOT NULL,
    [sizeBytes] INT NOT NULL,
    [storageKey] NVARCHAR(450) NOT NULL,
    [sha256] NVARCHAR(450) NOT NULL,
    [isInline] BIT NOT NULL CONSTRAINT [Attachment_isInline_df] DEFAULT 0,
    [uploadedById] NVARCHAR(450),
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [Attachment_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [deletedAt] DATETIME2,
    CONSTRAINT [Attachment_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [Attachment_storageKey_key] UNIQUE NONCLUSTERED ([storageKey])
);

-- CreateTable
CREATE TABLE [dbo].[Job] (
    [id] NVARCHAR(450) NOT NULL,
    [type] NVARCHAR(450) NOT NULL,
    [payload] NVARCHAR(max) NOT NULL,
    [status] NVARCHAR(450) NOT NULL CONSTRAINT [Job_status_df] DEFAULT 'QUEUED',
    [runAt] DATETIME2 NOT NULL CONSTRAINT [Job_runAt_df] DEFAULT CURRENT_TIMESTAMP,
    [attempts] INT NOT NULL CONSTRAINT [Job_attempts_df] DEFAULT 0,
    [maxAttempts] INT NOT NULL CONSTRAINT [Job_maxAttempts_df] DEFAULT 5,
    [lockedBy] NVARCHAR(450),
    [lockedUntil] DATETIME2,
    [lastError] NVARCHAR(max),
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [Job_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    CONSTRAINT [Job_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[Translation] (
    [id] NVARCHAR(450) NOT NULL,
    [entity] NVARCHAR(450) NOT NULL,
    [entityId] NVARCHAR(450) NOT NULL,
    [field] NVARCHAR(450) NOT NULL,
    [locale] NVARCHAR(450) NOT NULL,
    [value] NVARCHAR(max) NOT NULL,
    CONSTRAINT [Translation_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [Translation_entity_entityId_field_locale_key] UNIQUE NONCLUSTERED ([entity],[entityId],[field],[locale])
);

-- CreateTable
CREATE TABLE [dbo].[Language] (
    [code] NVARCHAR(450) NOT NULL,
    [nativeName] NVARCHAR(450) NOT NULL,
    [englishName] NVARCHAR(450) NOT NULL,
    [direction] NVARCHAR(450) NOT NULL CONSTRAINT [Language_direction_df] DEFAULT 'ltr',
    [isEnabled] BIT NOT NULL CONSTRAINT [Language_isEnabled_df] DEFAULT 0,
    [isDefault] BIT NOT NULL CONSTRAINT [Language_isDefault_df] DEFAULT 0,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [Language_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    CONSTRAINT [Language_pkey] PRIMARY KEY CLUSTERED ([code])
);

-- CreateTable
CREATE TABLE [dbo].[UiMessage] (
    [id] NVARCHAR(450) NOT NULL,
    [locale] NVARCHAR(450) NOT NULL,
    [namespace] NVARCHAR(450) NOT NULL,
    [key] NVARCHAR(450) NOT NULL,
    [value] NVARCHAR(max) NOT NULL,
    [updatedAt] DATETIME2 NOT NULL,
    [updatedBy] NVARCHAR(450),
    CONSTRAINT [UiMessage_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [UiMessage_locale_namespace_key_key] UNIQUE NONCLUSTERED ([locale],[namespace],[key])
);

-- CreateTable
CREATE TABLE [dbo].[Role] (
    [id] NVARCHAR(450) NOT NULL,
    [key] NVARCHAR(450) NOT NULL,
    [name] NVARCHAR(450) NOT NULL,
    [description] NVARCHAR(max),
    [isSystem] BIT NOT NULL CONSTRAINT [Role_isSystem_df] DEFAULT 0,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [Role_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    [deletedAt] DATETIME2,
    CONSTRAINT [Role_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [Role_key_key] UNIQUE NONCLUSTERED ([key])
);

-- CreateTable
CREATE TABLE [dbo].[Permission] (
    [key] NVARCHAR(450) NOT NULL,
    [module] NVARCHAR(450) NOT NULL,
    [description] NVARCHAR(450),
    CONSTRAINT [Permission_pkey] PRIMARY KEY CLUSTERED ([key])
);

-- CreateTable
CREATE TABLE [dbo].[RolePermission] (
    [roleId] NVARCHAR(450) NOT NULL,
    [permissionKey] NVARCHAR(450) NOT NULL,
    CONSTRAINT [RolePermission_pkey] PRIMARY KEY CLUSTERED ([roleId],[permissionKey])
);

-- CreateTable
CREATE TABLE [dbo].[UserRole] (
    [userId] NVARCHAR(450) NOT NULL,
    [roleId] NVARCHAR(450) NOT NULL,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [UserRole_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [UserRole_pkey] PRIMARY KEY CLUSTERED ([userId],[roleId])
);

-- CreateTable
CREATE TABLE [dbo].[Department] (
    [id] NVARCHAR(450) NOT NULL,
    [name] NVARCHAR(450) NOT NULL,
    [code] NVARCHAR(450),
    [parentId] NVARCHAR(450),
    [managerId] NVARCHAR(450),
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [Department_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    [deletedAt] DATETIME2,
    CONSTRAINT [Department_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[Location] (
    [id] NVARCHAR(450) NOT NULL,
    [name] NVARCHAR(450) NOT NULL,
    [code] NVARCHAR(450),
    [address] NVARCHAR(max),
    [timeZone] NVARCHAR(450) NOT NULL CONSTRAINT [Location_timeZone_df] DEFAULT 'Asia/Bangkok',
    [calendarId] NVARCHAR(450),
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [Location_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    [deletedAt] DATETIME2,
    CONSTRAINT [Location_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[Team] (
    [id] NVARCHAR(450) NOT NULL,
    [name] NVARCHAR(450) NOT NULL,
    [email] NVARCHAR(450),
    [description] NVARCHAR(max),
    [isActive] BIT NOT NULL CONSTRAINT [Team_isActive_df] DEFAULT 1,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [Team_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    [deletedAt] DATETIME2,
    CONSTRAINT [Team_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[TeamMember] (
    [teamId] NVARCHAR(450) NOT NULL,
    [userId] NVARCHAR(450) NOT NULL,
    [isLead] BIT NOT NULL CONSTRAINT [TeamMember_isLead_df] DEFAULT 0,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [TeamMember_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [TeamMember_pkey] PRIMARY KEY CLUSTERED ([teamId],[userId])
);

-- CreateTable
CREATE TABLE [dbo].[BusinessCalendar] (
    [id] NVARCHAR(450) NOT NULL,
    [name] NVARCHAR(450) NOT NULL,
    [timeZone] NVARCHAR(450) NOT NULL CONSTRAINT [BusinessCalendar_timeZone_df] DEFAULT 'Asia/Bangkok',
    [workingHours] NVARCHAR(max) NOT NULL,
    [isDefault] BIT NOT NULL CONSTRAINT [BusinessCalendar_isDefault_df] DEFAULT 0,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [BusinessCalendar_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    [deletedAt] DATETIME2,
    CONSTRAINT [BusinessCalendar_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[Holiday] (
    [id] NVARCHAR(450) NOT NULL,
    [calendarId] NVARCHAR(450) NOT NULL,
    [date] DATETIME2 NOT NULL,
    [name] NVARCHAR(450) NOT NULL,
    CONSTRAINT [Holiday_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [Holiday_calendarId_date_key] UNIQUE NONCLUSTERED ([calendarId],[date])
);

-- CreateTable
CREATE TABLE [dbo].[SlaPolicy] (
    [id] NVARCHAR(450) NOT NULL,
    [name] NVARCHAR(450) NOT NULL,
    [sortOrder] INT NOT NULL,
    [conditions] NVARCHAR(max) NOT NULL,
    [calendarId] NVARCHAR(450) NOT NULL,
    [isActive] BIT NOT NULL CONSTRAINT [SlaPolicy_isActive_df] DEFAULT 1,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [SlaPolicy_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    [deletedAt] DATETIME2,
    CONSTRAINT [SlaPolicy_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[SlaTarget] (
    [id] NVARCHAR(450) NOT NULL,
    [policyId] NVARCHAR(450) NOT NULL,
    [priority] NVARCHAR(450) NOT NULL,
    [metric] NVARCHAR(450) NOT NULL,
    [targetMinutes] INT NOT NULL,
    [warnPercent] INT NOT NULL CONSTRAINT [SlaTarget_warnPercent_df] DEFAULT 80,
    CONSTRAINT [SlaTarget_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [SlaTarget_policyId_priority_metric_key] UNIQUE NONCLUSTERED ([policyId],[priority],[metric])
);

-- CreateTable
CREATE TABLE [dbo].[SlaClock] (
    [id] NVARCHAR(450) NOT NULL,
    [ticketId] NVARCHAR(450) NOT NULL,
    [policyId] NVARCHAR(450) NOT NULL,
    [metric] NVARCHAR(450) NOT NULL,
    [targetMinutes] INT NOT NULL,
    [startedAt] DATETIME2 NOT NULL,
    [pausedAt] DATETIME2,
    [pausedMinutes] INT NOT NULL CONSTRAINT [SlaClock_pausedMinutes_df] DEFAULT 0,
    [dueAt] DATETIME2 NOT NULL,
    [stoppedAt] DATETIME2,
    [breached] BIT NOT NULL CONSTRAINT [SlaClock_breached_df] DEFAULT 0,
    [warnedAt] DATETIME2,
    CONSTRAINT [SlaClock_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[PriorityMatrix] (
    [id] NVARCHAR(450) NOT NULL,
    [impact] NVARCHAR(450) NOT NULL,
    [urgency] NVARCHAR(450) NOT NULL,
    [priority] NVARCHAR(450) NOT NULL,
    CONSTRAINT [PriorityMatrix_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [PriorityMatrix_impact_urgency_key] UNIQUE NONCLUSTERED ([impact],[urgency])
);

-- CreateTable
CREATE TABLE [dbo].[KbCategory] (
    [id] NVARCHAR(450) NOT NULL,
    [parentId] NVARCHAR(450),
    [name] NVARCHAR(450) NOT NULL,
    [sortOrder] INT NOT NULL CONSTRAINT [KbCategory_sortOrder_df] DEFAULT 0,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [KbCategory_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    [deletedAt] DATETIME2,
    CONSTRAINT [KbCategory_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[KbArticle] (
    [id] NVARCHAR(450) NOT NULL,
    [slug] NVARCHAR(450) NOT NULL,
    [categoryId] NVARCHAR(450),
    [title] NVARCHAR(450) NOT NULL,
    [bodyHtml] NVARCHAR(max) NOT NULL,
    [status] NVARCHAR(450) NOT NULL CONSTRAINT [KbArticle_status_df] DEFAULT 'DRAFT',
    [audience] NVARCHAR(450) NOT NULL CONSTRAINT [KbArticle_audience_df] DEFAULT 'PUBLIC',
    [locale] NVARCHAR(450) NOT NULL CONSTRAINT [KbArticle_locale_df] DEFAULT 'en',
    [version] INT NOT NULL CONSTRAINT [KbArticle_version_df] DEFAULT 1,
    [authorId] NVARCHAR(450),
    [ownerId] NVARCHAR(450),
    [sourceTicketId] NVARCHAR(450),
    [publishedAt] DATETIME2,
    [reviewDueAt] DATETIME2,
    [viewCount] INT NOT NULL CONSTRAINT [KbArticle_viewCount_df] DEFAULT 0,
    [helpfulCount] INT NOT NULL CONSTRAINT [KbArticle_helpfulCount_df] DEFAULT 0,
    [notHelpfulCount] INT NOT NULL CONSTRAINT [KbArticle_notHelpfulCount_df] DEFAULT 0,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [KbArticle_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    [deletedAt] DATETIME2,
    CONSTRAINT [KbArticle_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [KbArticle_slug_key] UNIQUE NONCLUSTERED ([slug])
);

-- CreateTable
CREATE TABLE [dbo].[KbArticleVersion] (
    [id] NVARCHAR(450) NOT NULL,
    [articleId] NVARCHAR(450) NOT NULL,
    [locale] NVARCHAR(450) NOT NULL,
    [version] INT NOT NULL,
    [title] NVARCHAR(450) NOT NULL,
    [bodyHtml] NVARCHAR(max) NOT NULL,
    [changeNote] NVARCHAR(450),
    [authorId] NVARCHAR(450),
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [KbArticleVersion_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [KbArticleVersion_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [KbArticleVersion_articleId_locale_version_key] UNIQUE NONCLUSTERED ([articleId],[locale],[version])
);

-- CreateTable
CREATE TABLE [dbo].[KbTranslation] (
    [id] NVARCHAR(450) NOT NULL,
    [articleId] NVARCHAR(450) NOT NULL,
    [locale] NVARCHAR(450) NOT NULL,
    [title] NVARCHAR(450) NOT NULL,
    [bodyHtml] NVARCHAR(max) NOT NULL,
    [status] NVARCHAR(450) NOT NULL CONSTRAINT [KbTranslation_status_df] DEFAULT 'DRAFT',
    [version] INT NOT NULL CONSTRAINT [KbTranslation_version_df] DEFAULT 1,
    [updatedAt] DATETIME2 NOT NULL,
    CONSTRAINT [KbTranslation_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [KbTranslation_articleId_locale_key] UNIQUE NONCLUSTERED ([articleId],[locale])
);

-- CreateTable
CREATE TABLE [dbo].[KbFeedback] (
    [id] NVARCHAR(450) NOT NULL,
    [articleId] NVARCHAR(450) NOT NULL,
    [userId] NVARCHAR(450),
    [helpful] BIT NOT NULL,
    [comment] NVARCHAR(max),
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [KbFeedback_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [KbFeedback_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[AssetType] (
    [id] NVARCHAR(450) NOT NULL,
    [key] NVARCHAR(450) NOT NULL,
    [name] NVARCHAR(450) NOT NULL,
    [icon] NVARCHAR(450),
    [fieldSchema] NVARCHAR(max),
    [isActive] BIT NOT NULL CONSTRAINT [AssetType_isActive_df] DEFAULT 1,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [AssetType_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    [deletedAt] DATETIME2,
    CONSTRAINT [AssetType_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [AssetType_key_key] UNIQUE NONCLUSTERED ([key])
);

-- CreateTable
CREATE TABLE [dbo].[Asset] (
    [id] NVARCHAR(450) NOT NULL,
    [assetTag] NVARCHAR(450) NOT NULL,
    [name] NVARCHAR(450) NOT NULL,
    [typeId] NVARCHAR(450) NOT NULL,
    [manufacturer] NVARCHAR(450),
    [model] NVARCHAR(450),
    [serialNumber] NVARCHAR(450),
    [status] NVARCHAR(450) NOT NULL,
    [assignedToId] NVARCHAR(450),
    [locationId] NVARCHAR(450),
    [purchaseDate] DATETIME2,
    [warrantyEnd] DATETIME2,
    [vendor] NVARCHAR(450),
    [cost] DECIMAL(32,16),
    [currency] NVARCHAR(450) CONSTRAINT [Asset_currency_df] DEFAULT 'THB',
    [customFields] NVARCHAR(max),
    [notes] NVARCHAR(max),
    [deviceId] NVARCHAR(450),
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [Asset_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    [deletedAt] DATETIME2,
    CONSTRAINT [Asset_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [Asset_assetTag_key] UNIQUE NONCLUSTERED ([assetTag])
);

-- CreateTable
CREATE TABLE [dbo].[AssetEvent] (
    [id] NVARCHAR(450) NOT NULL,
    [assetId] NVARCHAR(450) NOT NULL,
    [actorId] NVARCHAR(450),
    [kind] NVARCHAR(450) NOT NULL,
    [field] NVARCHAR(450),
    [oldValue] NVARCHAR(max),
    [newValue] NVARCHAR(max),
    [note] NVARCHAR(max),
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [AssetEvent_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [AssetEvent_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[Ticket] (
    [id] NVARCHAR(450) NOT NULL,
    [number] NVARCHAR(450) NOT NULL,
    [type] NVARCHAR(450) NOT NULL,
    [title] NVARCHAR(450) NOT NULL,
    [descriptionHtml] NVARCHAR(max) NOT NULL,
    [statusId] NVARCHAR(450) NOT NULL,
    [statusCategory] NVARCHAR(450) NOT NULL,
    [impact] NVARCHAR(450) NOT NULL,
    [urgency] NVARCHAR(450) NOT NULL,
    [priority] NVARCHAR(450) NOT NULL,
    [priorityOverrideReason] NVARCHAR(450),
    [source] NVARCHAR(450) NOT NULL,
    [requesterId] NVARCHAR(450) NOT NULL,
    [onBehalfOfId] NVARCHAR(450),
    [assigneeId] NVARCHAR(450),
    [teamId] NVARCHAR(450),
    [categoryId] NVARCHAR(450),
    [serviceId] NVARCHAR(450),
    [catalogItemId] NVARCHAR(450),
    [locationId] NVARCHAR(450),
    [formAnswers] NVARCHAR(max),
    [isMajorIncident] BIT NOT NULL CONSTRAINT [Ticket_isMajorIncident_df] DEFAULT 0,
    [firstRespondedAt] DATETIME2,
    [resolvedAt] DATETIME2,
    [closedAt] DATETIME2,
    [resolutionCode] NVARCHAR(450),
    [resolutionNote] NVARCHAR(max),
    [parentId] NVARCHAR(450),
    [mergedIntoId] NVARCHAR(450),
    [emailThreadKey] NVARCHAR(450),
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [Ticket_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    [deletedAt] DATETIME2,
    CONSTRAINT [Ticket_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [Ticket_number_key] UNIQUE NONCLUSTERED ([number])
);

-- CreateTable
CREATE TABLE [dbo].[Status] (
    [id] NVARCHAR(450) NOT NULL,
    [key] NVARCHAR(450) NOT NULL,
    [category] NVARCHAR(450) NOT NULL,
    [sortOrder] INT NOT NULL,
    [isDefault] BIT NOT NULL CONSTRAINT [Status_isDefault_df] DEFAULT 0,
    [isActive] BIT NOT NULL CONSTRAINT [Status_isActive_df] DEFAULT 1,
    [label] NVARCHAR(450) NOT NULL,
    CONSTRAINT [Status_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [Status_key_key] UNIQUE NONCLUSTERED ([key])
);

-- CreateTable
CREATE TABLE [dbo].[TicketComment] (
    [id] NVARCHAR(450) NOT NULL,
    [ticketId] NVARCHAR(450) NOT NULL,
    [authorId] NVARCHAR(450),
    [visibility] NVARCHAR(450) NOT NULL,
    [bodyHtml] NVARCHAR(max) NOT NULL,
    [channel] NVARCHAR(450) NOT NULL,
    [externalId] NVARCHAR(450),
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [TicketComment_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [editedAt] DATETIME2,
    [deletedAt] DATETIME2,
    CONSTRAINT [TicketComment_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[TicketEvent] (
    [id] NVARCHAR(450) NOT NULL,
    [ticketId] NVARCHAR(450) NOT NULL,
    [actorId] NVARCHAR(450),
    [kind] NVARCHAR(450) NOT NULL,
    [field] NVARCHAR(450),
    [oldValue] NVARCHAR(max),
    [newValue] NVARCHAR(max),
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [TicketEvent_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [TicketEvent_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[TicketLink] (
    [id] NVARCHAR(450) NOT NULL,
    [fromTicketId] NVARCHAR(450) NOT NULL,
    [toTicketId] NVARCHAR(450) NOT NULL,
    [kind] NVARCHAR(450) NOT NULL,
    [createdById] NVARCHAR(450),
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [TicketLink_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [TicketLink_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [TicketLink_fromTicketId_toTicketId_kind_key] UNIQUE NONCLUSTERED ([fromTicketId],[toTicketId],[kind])
);

-- CreateTable
CREATE TABLE [dbo].[TicketAsset] (
    [ticketId] NVARCHAR(450) NOT NULL,
    [assetId] NVARCHAR(450) NOT NULL,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [TicketAsset_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [TicketAsset_pkey] PRIMARY KEY CLUSTERED ([ticketId],[assetId])
);

-- CreateTable
CREATE TABLE [dbo].[Tag] (
    [id] NVARCHAR(450) NOT NULL,
    [name] NVARCHAR(450) NOT NULL,
    [nameNormalized] NVARCHAR(450) NOT NULL,
    CONSTRAINT [Tag_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [Tag_nameNormalized_key] UNIQUE NONCLUSTERED ([nameNormalized])
);

-- CreateTable
CREATE TABLE [dbo].[TicketTag] (
    [ticketId] NVARCHAR(450) NOT NULL,
    [tagId] NVARCHAR(450) NOT NULL,
    CONSTRAINT [TicketTag_pkey] PRIMARY KEY CLUSTERED ([ticketId],[tagId])
);

-- CreateTable
CREATE TABLE [dbo].[TicketWatcher] (
    [ticketId] NVARCHAR(450) NOT NULL,
    [userId] NVARCHAR(450) NOT NULL,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [TicketWatcher_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [TicketWatcher_pkey] PRIMARY KEY CLUSTERED ([ticketId],[userId])
);

-- CreateTable
CREATE TABLE [dbo].[SavedView] (
    [id] NVARCHAR(450) NOT NULL,
    [name] NVARCHAR(450) NOT NULL,
    [scope] NVARCHAR(450) NOT NULL,
    [ownerId] NVARCHAR(450),
    [teamId] NVARCHAR(450),
    [filters] NVARCHAR(max) NOT NULL,
    [sort] NVARCHAR(450),
    [columns] NVARCHAR(max),
    [sortOrder] INT NOT NULL CONSTRAINT [SavedView_sortOrder_df] DEFAULT 0,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [SavedView_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    [deletedAt] DATETIME2,
    CONSTRAINT [SavedView_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[CannedResponse] (
    [id] NVARCHAR(450) NOT NULL,
    [title] NVARCHAR(450) NOT NULL,
    [bodyHtml] NVARCHAR(max) NOT NULL,
    [ownerId] NVARCHAR(450),
    [teamId] NVARCHAR(450),
    [isShared] BIT NOT NULL CONSTRAINT [CannedResponse_isShared_df] DEFAULT 0,
    [categoryId] NVARCHAR(450),
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [CannedResponse_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    [deletedAt] DATETIME2,
    CONSTRAINT [CannedResponse_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[Counter] (
    [key] NVARCHAR(450) NOT NULL,
    [value] INT NOT NULL,
    CONSTRAINT [Counter_pkey] PRIMARY KEY CLUSTERED ([key])
);

-- CreateTable
CREATE TABLE [dbo].[CustomFieldDef] (
    [id] NVARCHAR(450) NOT NULL,
    [entity] NVARCHAR(450) NOT NULL,
    [key] NVARCHAR(450) NOT NULL,
    [label] NVARCHAR(450) NOT NULL,
    [fieldType] NVARCHAR(450) NOT NULL,
    [options] NVARCHAR(max),
    [isRequired] BIT NOT NULL CONSTRAINT [CustomFieldDef_isRequired_df] DEFAULT 0,
    [sortOrder] INT NOT NULL CONSTRAINT [CustomFieldDef_sortOrder_df] DEFAULT 0,
    [isActive] BIT NOT NULL CONSTRAINT [CustomFieldDef_isActive_df] DEFAULT 1,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [CustomFieldDef_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    CONSTRAINT [CustomFieldDef_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [CustomFieldDef_entity_key_key] UNIQUE NONCLUSTERED ([entity],[key])
);

-- CreateTable
CREATE TABLE [dbo].[CustomFieldValue] (
    [id] NVARCHAR(450) NOT NULL,
    [defId] NVARCHAR(450) NOT NULL,
    [entityId] NVARCHAR(450) NOT NULL,
    [value] NVARCHAR(max) NOT NULL,
    [updatedAt] DATETIME2 NOT NULL,
    CONSTRAINT [CustomFieldValue_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [CustomFieldValue_defId_entityId_key] UNIQUE NONCLUSTERED ([defId],[entityId])
);

-- CreateTable
CREATE TABLE [dbo].[TimeEntry] (
    [id] NVARCHAR(450) NOT NULL,
    [ticketId] NVARCHAR(450) NOT NULL,
    [userId] NVARCHAR(450) NOT NULL,
    [minutes] INT NOT NULL,
    [note] NVARCHAR(max),
    [workedAt] DATETIME2 NOT NULL,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [TimeEntry_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [TimeEntry_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateIndex
CREATE NONCLUSTERED INDEX [SystemRole_systemId_idx] ON [dbo].[SystemRole]([systemId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [SystemAccount_systemId_accountName_idx] ON [dbo].[SystemAccount]([systemId], [accountName]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [SystemAccount_userId_idx] ON [dbo].[SystemAccount]([userId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [AccessGrant_accountId_revokedAt_idx] ON [dbo].[AccessGrant]([accountId], [revokedAt]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [AccessGrant_roleId_idx] ON [dbo].[AccessGrant]([roleId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [AccessReviewItem_campaignId_reviewerId_idx] ON [dbo].[AccessReviewItem]([campaignId], [reviewerId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [AccessReviewItem_grantId_idx] ON [dbo].[AccessReviewItem]([grantId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [AccessImport_systemId_importedAt_idx] ON [dbo].[AccessImport]([systemId], [importedAt]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [AccessException_systemId_idx] ON [dbo].[AccessException]([systemId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Category_parentId_idx] ON [dbo].[Category]([parentId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [CatalogItem_serviceId_idx] ON [dbo].[CatalogItem]([serviceId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [CatalogItem_categoryId_idx] ON [dbo].[CatalogItem]([categoryId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [ApprovalStep_chainId_sortOrder_idx] ON [dbo].[ApprovalStep]([chainId], [sortOrder]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Approval_ticketId_idx] ON [dbo].[Approval]([ticketId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Approval_approverId_status_idx] ON [dbo].[Approval]([approverId], [status]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [User_departmentId_idx] ON [dbo].[User]([departmentId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [User_managerId_idx] ON [dbo].[User]([managerId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [User_employeeId_idx] ON [dbo].[User]([employeeId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Session_userId_idx] ON [dbo].[Session]([userId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Session_expiresAt_idx] ON [dbo].[Session]([expiresAt]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [MfaSecret_userId_idx] ON [dbo].[MfaSecret]([userId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [MfaRecoveryCode_userId_idx] ON [dbo].[MfaRecoveryCode]([userId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [PasswordResetToken_userId_idx] ON [dbo].[PasswordResetToken]([userId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [ApiToken_userId_idx] ON [dbo].[ApiToken]([userId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [NotificationRule_event_idx] ON [dbo].[NotificationRule]([event]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Notification_userId_readAt_idx] ON [dbo].[Notification]([userId], [readAt]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Notification_userId_createdAt_idx] ON [dbo].[Notification]([userId], [createdAt]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [DeliveryLog_createdAt_idx] ON [dbo].[DeliveryLog]([createdAt]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [DeliveryLog_status_createdAt_idx] ON [dbo].[DeliveryLog]([status], [createdAt]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [InboundMessage_status_createdAt_idx] ON [dbo].[InboundMessage]([status], [createdAt]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [AutomationRule_trigger_isActive_idx] ON [dbo].[AutomationRule]([trigger], [isActive]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [AutomationRun_ruleId_startedAt_idx] ON [dbo].[AutomationRun]([ruleId], [startedAt]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [AuditLog_at_idx] ON [dbo].[AuditLog]([at]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [AuditLog_entity_entityId_idx] ON [dbo].[AuditLog]([entity], [entityId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [AuditLog_actorId_at_idx] ON [dbo].[AuditLog]([actorId], [at]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Attachment_entity_entityId_idx] ON [dbo].[Attachment]([entity], [entityId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Job_status_runAt_idx] ON [dbo].[Job]([status], [runAt]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [RolePermission_permissionKey_idx] ON [dbo].[RolePermission]([permissionKey]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [UserRole_roleId_idx] ON [dbo].[UserRole]([roleId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Department_parentId_idx] ON [dbo].[Department]([parentId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [TeamMember_userId_idx] ON [dbo].[TeamMember]([userId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [SlaClock_stoppedAt_dueAt_idx] ON [dbo].[SlaClock]([stoppedAt], [dueAt]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [SlaClock_ticketId_idx] ON [dbo].[SlaClock]([ticketId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [KbArticle_status_audience_idx] ON [dbo].[KbArticle]([status], [audience]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [KbArticle_categoryId_idx] ON [dbo].[KbArticle]([categoryId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [KbFeedback_articleId_idx] ON [dbo].[KbFeedback]([articleId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Asset_serialNumber_idx] ON [dbo].[Asset]([serialNumber]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Asset_assignedToId_idx] ON [dbo].[Asset]([assignedToId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Asset_typeId_idx] ON [dbo].[Asset]([typeId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [AssetEvent_assetId_createdAt_idx] ON [dbo].[AssetEvent]([assetId], [createdAt]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Ticket_statusCategory_teamId_idx] ON [dbo].[Ticket]([statusCategory], [teamId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Ticket_assigneeId_statusCategory_idx] ON [dbo].[Ticket]([assigneeId], [statusCategory]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Ticket_requesterId_createdAt_idx] ON [dbo].[Ticket]([requesterId], [createdAt]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Ticket_createdAt_idx] ON [dbo].[Ticket]([createdAt]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Ticket_parentId_idx] ON [dbo].[Ticket]([parentId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Ticket_emailThreadKey_idx] ON [dbo].[Ticket]([emailThreadKey]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [TicketComment_ticketId_createdAt_idx] ON [dbo].[TicketComment]([ticketId], [createdAt]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [TicketComment_externalId_idx] ON [dbo].[TicketComment]([externalId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [TicketEvent_ticketId_createdAt_idx] ON [dbo].[TicketEvent]([ticketId], [createdAt]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [TicketLink_toTicketId_idx] ON [dbo].[TicketLink]([toTicketId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [TicketAsset_assetId_idx] ON [dbo].[TicketAsset]([assetId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [TicketTag_tagId_idx] ON [dbo].[TicketTag]([tagId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [TicketWatcher_userId_idx] ON [dbo].[TicketWatcher]([userId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [SavedView_ownerId_idx] ON [dbo].[SavedView]([ownerId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [CannedResponse_ownerId_idx] ON [dbo].[CannedResponse]([ownerId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [CustomFieldValue_entityId_idx] ON [dbo].[CustomFieldValue]([entityId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [TimeEntry_ticketId_idx] ON [dbo].[TimeEntry]([ticketId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [TimeEntry_userId_workedAt_idx] ON [dbo].[TimeEntry]([userId], [workedAt]);

-- AddForeignKey
ALTER TABLE [dbo].[SystemRole] ADD CONSTRAINT [SystemRole_systemId_fkey] FOREIGN KEY ([systemId]) REFERENCES [dbo].[System]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[SystemAccount] ADD CONSTRAINT [SystemAccount_systemId_fkey] FOREIGN KEY ([systemId]) REFERENCES [dbo].[System]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[AccessGrant] ADD CONSTRAINT [AccessGrant_accountId_fkey] FOREIGN KEY ([accountId]) REFERENCES [dbo].[SystemAccount]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[AccessGrant] ADD CONSTRAINT [AccessGrant_roleId_fkey] FOREIGN KEY ([roleId]) REFERENCES [dbo].[SystemRole]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[AccessReviewItem] ADD CONSTRAINT [AccessReviewItem_campaignId_fkey] FOREIGN KEY ([campaignId]) REFERENCES [dbo].[AccessReviewCampaign]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[AccessImport] ADD CONSTRAINT [AccessImport_systemId_fkey] FOREIGN KEY ([systemId]) REFERENCES [dbo].[System]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[Category] ADD CONSTRAINT [Category_parentId_fkey] FOREIGN KEY ([parentId]) REFERENCES [dbo].[Category]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[CatalogItem] ADD CONSTRAINT [CatalogItem_serviceId_fkey] FOREIGN KEY ([serviceId]) REFERENCES [dbo].[Service]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[CatalogItem] ADD CONSTRAINT [CatalogItem_categoryId_fkey] FOREIGN KEY ([categoryId]) REFERENCES [dbo].[Category]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[CatalogItem] ADD CONSTRAINT [CatalogItem_approvalChainId_fkey] FOREIGN KEY ([approvalChainId]) REFERENCES [dbo].[ApprovalChain]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[CatalogItemTranslation] ADD CONSTRAINT [CatalogItemTranslation_catalogItemId_fkey] FOREIGN KEY ([catalogItemId]) REFERENCES [dbo].[CatalogItem]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[ApprovalStep] ADD CONSTRAINT [ApprovalStep_chainId_fkey] FOREIGN KEY ([chainId]) REFERENCES [dbo].[ApprovalChain]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[User] ADD CONSTRAINT [User_departmentId_fkey] FOREIGN KEY ([departmentId]) REFERENCES [dbo].[Department]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[User] ADD CONSTRAINT [User_locationId_fkey] FOREIGN KEY ([locationId]) REFERENCES [dbo].[Location]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[User] ADD CONSTRAINT [User_managerId_fkey] FOREIGN KEY ([managerId]) REFERENCES [dbo].[User]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[Session] ADD CONSTRAINT [Session_userId_fkey] FOREIGN KEY ([userId]) REFERENCES [dbo].[User]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[MfaSecret] ADD CONSTRAINT [MfaSecret_userId_fkey] FOREIGN KEY ([userId]) REFERENCES [dbo].[User]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[MfaRecoveryCode] ADD CONSTRAINT [MfaRecoveryCode_userId_fkey] FOREIGN KEY ([userId]) REFERENCES [dbo].[User]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[PasswordResetToken] ADD CONSTRAINT [PasswordResetToken_userId_fkey] FOREIGN KEY ([userId]) REFERENCES [dbo].[User]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[ApiToken] ADD CONSTRAINT [ApiToken_userId_fkey] FOREIGN KEY ([userId]) REFERENCES [dbo].[User]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[UserPreference] ADD CONSTRAINT [UserPreference_userId_fkey] FOREIGN KEY ([userId]) REFERENCES [dbo].[User]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[InboundMessage] ADD CONSTRAINT [InboundMessage_channelConfigId_fkey] FOREIGN KEY ([channelConfigId]) REFERENCES [dbo].[ChannelConfig]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[AutomationRun] ADD CONSTRAINT [AutomationRun_ruleId_fkey] FOREIGN KEY ([ruleId]) REFERENCES [dbo].[AutomationRule]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[RolePermission] ADD CONSTRAINT [RolePermission_roleId_fkey] FOREIGN KEY ([roleId]) REFERENCES [dbo].[Role]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[RolePermission] ADD CONSTRAINT [RolePermission_permissionKey_fkey] FOREIGN KEY ([permissionKey]) REFERENCES [dbo].[Permission]([key]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[UserRole] ADD CONSTRAINT [UserRole_userId_fkey] FOREIGN KEY ([userId]) REFERENCES [dbo].[User]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[UserRole] ADD CONSTRAINT [UserRole_roleId_fkey] FOREIGN KEY ([roleId]) REFERENCES [dbo].[Role]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[Department] ADD CONSTRAINT [Department_parentId_fkey] FOREIGN KEY ([parentId]) REFERENCES [dbo].[Department]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[TeamMember] ADD CONSTRAINT [TeamMember_teamId_fkey] FOREIGN KEY ([teamId]) REFERENCES [dbo].[Team]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[TeamMember] ADD CONSTRAINT [TeamMember_userId_fkey] FOREIGN KEY ([userId]) REFERENCES [dbo].[User]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[Holiday] ADD CONSTRAINT [Holiday_calendarId_fkey] FOREIGN KEY ([calendarId]) REFERENCES [dbo].[BusinessCalendar]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[SlaPolicy] ADD CONSTRAINT [SlaPolicy_calendarId_fkey] FOREIGN KEY ([calendarId]) REFERENCES [dbo].[BusinessCalendar]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[SlaTarget] ADD CONSTRAINT [SlaTarget_policyId_fkey] FOREIGN KEY ([policyId]) REFERENCES [dbo].[SlaPolicy]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[SlaClock] ADD CONSTRAINT [SlaClock_ticketId_fkey] FOREIGN KEY ([ticketId]) REFERENCES [dbo].[Ticket]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[SlaClock] ADD CONSTRAINT [SlaClock_policyId_fkey] FOREIGN KEY ([policyId]) REFERENCES [dbo].[SlaPolicy]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[KbCategory] ADD CONSTRAINT [KbCategory_parentId_fkey] FOREIGN KEY ([parentId]) REFERENCES [dbo].[KbCategory]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[KbArticle] ADD CONSTRAINT [KbArticle_categoryId_fkey] FOREIGN KEY ([categoryId]) REFERENCES [dbo].[KbCategory]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[KbArticleVersion] ADD CONSTRAINT [KbArticleVersion_articleId_fkey] FOREIGN KEY ([articleId]) REFERENCES [dbo].[KbArticle]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[KbTranslation] ADD CONSTRAINT [KbTranslation_articleId_fkey] FOREIGN KEY ([articleId]) REFERENCES [dbo].[KbArticle]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[KbFeedback] ADD CONSTRAINT [KbFeedback_articleId_fkey] FOREIGN KEY ([articleId]) REFERENCES [dbo].[KbArticle]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[Asset] ADD CONSTRAINT [Asset_typeId_fkey] FOREIGN KEY ([typeId]) REFERENCES [dbo].[AssetType]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[AssetEvent] ADD CONSTRAINT [AssetEvent_assetId_fkey] FOREIGN KEY ([assetId]) REFERENCES [dbo].[Asset]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[Ticket] ADD CONSTRAINT [Ticket_requesterId_fkey] FOREIGN KEY ([requesterId]) REFERENCES [dbo].[User]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[Ticket] ADD CONSTRAINT [Ticket_assigneeId_fkey] FOREIGN KEY ([assigneeId]) REFERENCES [dbo].[User]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[Ticket] ADD CONSTRAINT [Ticket_statusId_fkey] FOREIGN KEY ([statusId]) REFERENCES [dbo].[Status]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[Ticket] ADD CONSTRAINT [Ticket_teamId_fkey] FOREIGN KEY ([teamId]) REFERENCES [dbo].[Team]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[Ticket] ADD CONSTRAINT [Ticket_parentId_fkey] FOREIGN KEY ([parentId]) REFERENCES [dbo].[Ticket]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[Ticket] ADD CONSTRAINT [Ticket_mergedIntoId_fkey] FOREIGN KEY ([mergedIntoId]) REFERENCES [dbo].[Ticket]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[TicketComment] ADD CONSTRAINT [TicketComment_ticketId_fkey] FOREIGN KEY ([ticketId]) REFERENCES [dbo].[Ticket]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[TicketEvent] ADD CONSTRAINT [TicketEvent_ticketId_fkey] FOREIGN KEY ([ticketId]) REFERENCES [dbo].[Ticket]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[TicketLink] ADD CONSTRAINT [TicketLink_fromTicketId_fkey] FOREIGN KEY ([fromTicketId]) REFERENCES [dbo].[Ticket]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[TicketLink] ADD CONSTRAINT [TicketLink_toTicketId_fkey] FOREIGN KEY ([toTicketId]) REFERENCES [dbo].[Ticket]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[TicketAsset] ADD CONSTRAINT [TicketAsset_ticketId_fkey] FOREIGN KEY ([ticketId]) REFERENCES [dbo].[Ticket]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[TicketAsset] ADD CONSTRAINT [TicketAsset_assetId_fkey] FOREIGN KEY ([assetId]) REFERENCES [dbo].[Asset]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[TicketTag] ADD CONSTRAINT [TicketTag_ticketId_fkey] FOREIGN KEY ([ticketId]) REFERENCES [dbo].[Ticket]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[TicketTag] ADD CONSTRAINT [TicketTag_tagId_fkey] FOREIGN KEY ([tagId]) REFERENCES [dbo].[Tag]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[TicketWatcher] ADD CONSTRAINT [TicketWatcher_ticketId_fkey] FOREIGN KEY ([ticketId]) REFERENCES [dbo].[Ticket]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[CustomFieldValue] ADD CONSTRAINT [CustomFieldValue_defId_fkey] FOREIGN KEY ([defId]) REFERENCES [dbo].[CustomFieldDef]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[TimeEntry] ADD CONSTRAINT [TimeEntry_ticketId_fkey] FOREIGN KEY ([ticketId]) REFERENCES [dbo].[Ticket]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
