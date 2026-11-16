import WhatsAppRoleAction from "../models/whatsappRoleAction.js";
import Role from "../models/roles.js";

/** Local copies of staff role codes (avoid circular import with staffRoleProfiles). */
const STAFF_ROLE_CODES = {
  principle: "lca-staff-principle",
  vice: "lca-staff-vice-principle",
  accounts: "lca-staff-account-officer",
  desk: "lca-staff-information-desk",
};

/** Kept local to avoid circular imports with whatsappMessaging.js */
export const WHATSAPP_ACTION_CATALOG = [
  {
    key: "student_admission",
    label: "Student Welcome",
    description: "Sent automatically for new admission when a student is added.",
  },
  {
    key: "user_welcome",
    label: "Staff (default)",
    description:
      "Fallback welcome when a staff user has no role-specific template.",
  },
  {
    key: "panelist_welcome",
    label: "Panelist",
    description: "Sent automatically when a new panelist is added.",
  },
  {
    key: "qualifier_welcome",
    label: "Qualifier",
    description:
      "Sent automatically when a new qualifier is added (includes payment details).",
  },
  {
    key: "fee_payment",
    label: "Fee Payment",
    description: "Sent automatically when a fee payment is recorded.",
  },
  {
    key: "fee_reminder",
    label: "Fee Reminder",
    description: "For pending fee reminders (use when sending reminders).",
  },
  {
    key: "fee_overdue",
    label: "Fee Overdue",
    description:
      "For students with overdue installments (past due date, still pending).",
  },
  {
    key: "custom",
    label: "Custom (manual)",
    description: "Not sent automatically — for tests or future use.",
  },
];

export const WHATSAPP_ACTION_KEYS = WHATSAPP_ACTION_CATALOG.map((p) => p.key);

/** Default action sets matching the previous hardcoded staffCommunication map. */
export const DEFAULT_ROLE_ACTION_PROFILES = {
  [STAFF_ROLE_CODES.principle]: {
    actions: [
      "custom",
      "student_admission",
      "qualifier_welcome",
      "fee_payment",
      "fee_reminder",
      "fee_overdue",
    ],
    savedTemplatesOnly: false,
  },
  [STAFF_ROLE_CODES.vice]: {
    actions: ["custom"],
    savedTemplatesOnly: false,
  },
  [STAFF_ROLE_CODES.accounts]: {
    actions: ["fee_payment", "fee_reminder", "fee_overdue"],
    savedTemplatesOnly: true,
  },
  [STAFF_ROLE_CODES.desk]: {
    actions: ["student_admission", "qualifier_welcome"],
    savedTemplatesOnly: true,
  },
};

/** Sync cache for staffCommunication (refreshed on seed/mutations). */
let roleActionCache = null;

export const invalidateWhatsAppRoleActionCache = () => {
  roleActionCache = null;
};

export const getWhatsAppActionCatalog = () =>
  WHATSAPP_ACTION_CATALOG.map((p) => ({ ...p }));

export const isValidWhatsAppActionKey = (action) =>
  WHATSAPP_ACTION_KEYS.includes(String(action || "").trim());

const loadCache = async () => {
  if (roleActionCache) return roleActionCache;
  const rows = await WhatsAppRoleAction.find()
    .select("role actions savedTemplatesOnly")
    .lean();
  const byRoleId = new Map();
  for (const row of rows) {
    byRoleId.set(String(row.role), {
      actions: Array.isArray(row.actions) ? row.actions.map(String) : [],
      savedTemplatesOnly: row.savedTemplatesOnly !== false,
    });
  }
  roleActionCache = { byRoleId, loadedAt: Date.now() };
  return roleActionCache;
};

/** Seed Principle / Vice / Accounts / Desk rows once when missing. */
export const ensureWhatsAppRoleActionDefaults = async () => {
  const codes = Object.keys(DEFAULT_ROLE_ACTION_PROFILES);
  const roles = await Role.find({
    managed: true,
    code: { $in: codes },
  })
    .select("_id code")
    .lean();

  for (const role of roles) {
    const profile = DEFAULT_ROLE_ACTION_PROFILES[role.code];
    if (!profile) continue;
    const existing = await WhatsAppRoleAction.findOne({ role: role._id });
    if (existing) continue;
    await WhatsAppRoleAction.create({
      role: role._id,
      actions: profile.actions,
      savedTemplatesOnly: profile.savedTemplatesOnly,
    });
  }
  invalidateWhatsAppRoleActionCache();
  await loadCache();
};

export const listWhatsAppRoleActionConfigs = async () => {
  await ensureWhatsAppRoleActionDefaults();
  const configs = await WhatsAppRoleAction.find()
    .populate({ path: "role", select: "_id name code description active managed" })
    .sort({ updatedAt: -1 })
    .lean();

  return configs
    .filter((row) => row.role && row.role.managed !== false)
    .map((row) => ({
      _id: row._id,
      role: row.role,
      roleId: String(row.role._id),
      actions: Array.isArray(row.actions) ? row.actions : [],
      savedTemplatesOnly: row.savedTemplatesOnly !== false,
      updatedAt: row.updatedAt,
      createdAt: row.createdAt,
    }));
};

export const getManagedWhatsAppRoleIds = async () => {
  await ensureWhatsAppRoleActionDefaults();
  const rows = await WhatsAppRoleAction.find().select("role").lean();
  return rows.map((row) => String(row.role));
};

/** Sync read of cached role actions for staffCommunication. */
export const getCachedCommunicationForRoles = (context) => {
  if (context?.owner) return null;
  if (!roleActionCache) return null;

  const roleIds = (context?.roles || [])
    .map((r) => String(r?._id || r?.id || r || ""))
    .filter(Boolean);
  if (!roleIds.length) return null;

  const processes = new Set();
  let savedTemplatesOnly = true;
  let matched = false;
  for (const roleId of roleIds) {
    const cfg = roleActionCache.byRoleId.get(String(roleId));
    if (!cfg) continue;
    matched = true;
    cfg.actions.forEach((a) => processes.add(a));
    if (!cfg.savedTemplatesOnly) savedTemplatesOnly = false;
  }
  if (!matched) return null;
  return { processes: [...processes], savedTemplatesOnly };
};

/** Warm cache (call from WhatsApp routes / template loads). */
export const warmWhatsAppRoleActionCache = async () => {
  await ensureWhatsAppRoleActionDefaults();
  await loadCache();
};

export const addWhatsAppRoleAction = async (roleId, { actions, savedTemplatesOnly } = {}) => {
  const role = await Role.findOne({ _id: roleId, managed: true });
  if (!role) {
    const err = new Error("Managed role not found");
    err.status = 404;
    throw err;
  }
  const existing = await WhatsAppRoleAction.findOne({ role: role._id });
  if (existing) {
    const err = new Error("Role is already managed for WhatsApp");
    err.status = 400;
    throw err;
  }

  const profile = role.code ? DEFAULT_ROLE_ACTION_PROFILES[role.code] : null;
  const nextActions = Array.isArray(actions)
    ? actions.filter(isValidWhatsAppActionKey)
    : profile?.actions || [];
  const nextSaved =
    savedTemplatesOnly != null
      ? Boolean(savedTemplatesOnly)
      : profile?.savedTemplatesOnly ?? true;

  const row = await WhatsAppRoleAction.create({
    role: role._id,
    actions: [...new Set(nextActions)],
    savedTemplatesOnly: nextSaved,
  });
  invalidateWhatsAppRoleActionCache();
  await loadCache();
  return row;
};

export const updateWhatsAppRoleAction = async (roleId, patch = {}) => {
  const row = await WhatsAppRoleAction.findOne({ role: roleId });
  if (!row) {
    const err = new Error("WhatsApp role config not found");
    err.status = 404;
    throw err;
  }
  if (patch.actions != null) {
    if (!Array.isArray(patch.actions)) {
      const err = new Error("actions must be an array");
      err.status = 400;
      throw err;
    }
    row.actions = [
      ...new Set(patch.actions.map(String).filter(isValidWhatsAppActionKey)),
    ];
  }
  if (patch.savedTemplatesOnly != null) {
    row.savedTemplatesOnly = Boolean(patch.savedTemplatesOnly);
  }
  await row.save();
  invalidateWhatsAppRoleActionCache();
  await loadCache();
  return row;
};

export const addActionToRole = async (roleId, action) => {
  const key = String(action || "").trim();
  if (!isValidWhatsAppActionKey(key)) {
    const err = new Error("Invalid WhatsApp action");
    err.status = 400;
    throw err;
  }
  const row = await WhatsAppRoleAction.findOne({ role: roleId });
  if (!row) {
    const err = new Error("WhatsApp role config not found");
    err.status = 404;
    throw err;
  }
  if (!row.actions.includes(key)) {
    row.actions.push(key);
    await row.save();
    invalidateWhatsAppRoleActionCache();
    await loadCache();
  }
  return row;
};

export const removeActionFromRole = async (roleId, action) => {
  const key = String(action || "").trim();
  const row = await WhatsAppRoleAction.findOne({ role: roleId });
  if (!row) {
    const err = new Error("WhatsApp role config not found");
    err.status = 404;
    throw err;
  }
  row.actions = (row.actions || []).filter((a) => a !== key);
  await row.save();
  invalidateWhatsAppRoleActionCache();
  await loadCache();
  return row;
};

export const removeWhatsAppRoleAction = async (roleId) => {
  const result = await WhatsAppRoleAction.findOneAndDelete({ role: roleId });
  if (!result) {
    const err = new Error("WhatsApp role config not found");
    err.status = 404;
    throw err;
  }
  invalidateWhatsAppRoleActionCache();
  await loadCache();
  return result;
};
