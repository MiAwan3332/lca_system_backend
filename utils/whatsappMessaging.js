import { accessContext } from './accessContext.js';
import { staffCommunication } from './staffRoleProfiles.js';
import moment from "moment";
import WhatsAppTemplate from "../models/whatsappTemplate.js";
import User from "../models/users.js";
import {
  getOpenWaConfig,
  isOpenWaConfigured,
  openWaRequest,
} from "./openwaClient.js";

/** Resolve the logged-in user who triggered a WhatsApp send. */
export const resolveWhatsAppSenderFromReq = async (req) => {
  const created_by = req?.user?.user?.id || req?.user?.user?._id || null;
  if (!created_by) {
    return { created_by: null, created_by_name: "" };
  }

  const tokenName = String(req?.user?.user?.name || "").trim();
  if (tokenName) {
    return { created_by, created_by_name: tokenName };
  }

  try {
    const user = await User.findById(created_by).select("name email").lean();
    return {
      created_by,
      created_by_name: String(user?.name || user?.email || "").trim(),
    };
  } catch {
    return { created_by, created_by_name: "" };
  }
};

/** System processes that can auto-send a WhatsApp template. */
export const WHATSAPP_PROCESSES = [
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

export const WHATSAPP_PROCESS_KEYS = WHATSAPP_PROCESSES.map((p) => p.key);

/**
 * Built-in people roles for Audience (roles only — no fee/action labels).
 * Staff roles are loaded dynamically from the Role collection.
 */
export const WHATSAPP_PEOPLE_ROLES = [
  {
    key: "students",
    label: "Students",
    description: "Enrolled students",
    kind: "people",
  },
  {
    key: "qualifiers",
    label: "Qualifiers",
    description: "Interview / qualifier candidates",
    kind: "people",
  },
  {
    key: "panelists",
    label: "Panelists",
    description: "Interview panel members",
    kind: "people",
  },
];

/** @deprecated use listWhatsAppAudienceRoles — kept for older imports */
export const WHATSAPP_AUDIENCES = WHATSAPP_PEOPLE_ROLES;

export const WHATSAPP_PEOPLE_ROLE_KEYS = WHATSAPP_PEOPLE_ROLES.map((a) => a.key);
export const WHATSAPP_AUDIENCE_KEYS = WHATSAPP_PEOPLE_ROLE_KEYS;

/** Audience catalog = people roles + managed staff roles (no actions). */
export const listWhatsAppAudienceRoles = async () => {
  const Role = (await import("../models/roles.js")).default;
  const staff = await Role.find({ managed: true, active: { $ne: false } })
    .select("_id name code description")
    .sort({ name: 1 })
    .lean();
  return [
    ...WHATSAPP_PEOPLE_ROLES.map((r) => ({ ...r })),
    ...staff.map((r) => ({
      key: String(r._id),
      label: r.name || r.code || String(r._id),
      description: r.description || r.code || "Staff role",
      kind: "staff",
      code: r.code || null,
    })),
  ];
};

const isAudienceRoleKey = (key, roleCatalogKeys = null) => {
  const value = String(key || "").trim();
  if (!value) return false;
  if (WHATSAPP_PEOPLE_ROLE_KEYS.includes(value)) return true;
  if (/^[a-f\d]{24}$/i.test(value)) return true;
  if (Array.isArray(roleCatalogKeys) && roleCatalogKeys.includes(value)) {
    return true;
  }
  return false;
};

/**
 * Template event actions — add / remove these on an audience template.
 * (Separate from legacy process keys used by the auto-send pipeline.)
 */
export const WHATSAPP_EVENT_ACTIONS = [
  {
    key: "add",
    label: "Add",
    description: "When a person is added / admitted / created",
  },
  {
    key: "remove",
    label: "Remove",
    description: "When a person is removed or deactivated",
  },
  {
    key: "shift",
    label: "Shift",
    description: "When batch / shift / transfer changes",
  },
  {
    key: "alert",
    label: "Alert",
    description: "General alert / announcement",
  },
  {
    key: "pay_pending_fee",
    label: "Pay pending fee",
    description: "Reminder to clear pending dues",
  },
  {
    key: "fee_payment",
    label: "Fee payment",
    description: "When a fee payment is recorded",
  },
  {
    key: "overdue",
    label: "Overdue",
    description: "When an installment is past due",
  },
];

export const WHATSAPP_EVENT_ACTION_KEYS = WHATSAPP_EVENT_ACTIONS.map((a) => a.key);

const ROLE_PROCESS_PREFIX = "role:";

export const roleProcessKey = (roleId) =>
  `${ROLE_PROCESS_PREFIX}${String(roleId || "").trim()}`;

export const parseRoleProcessId = (processKey) => {
  const raw = String(processKey || "").trim();
  if (!raw.startsWith(ROLE_PROCESS_PREFIX)) return null;
  const id = raw.slice(ROLE_PROCESS_PREFIX.length);
  return /^[a-f\d]{24}$/i.test(id) ? id : null;
};

/** Suggested audience roles for a legacy process key. */
export const defaultAudiencesForAction = (processKey) => {
  const roleId = parseRoleProcessId(processKey);
  if (roleId) return [roleId];
  switch (String(processKey || "").trim()) {
    case "student_admission":
      return ["students"];
    case "qualifier_welcome":
      return ["qualifiers"];
    case "panelist_welcome":
      return ["panelists"];
    case "user_welcome":
      return [];
    case "fee_payment":
    case "fee_reminder":
    case "fee_overdue":
      return ["students"];
    default:
      return ["students"];
  }
};

/** Suggested event action keys for a legacy process key. */
export const defaultActionsForProcess = (processKey) => {
  switch (String(processKey || "").trim()) {
    case "student_admission":
    case "qualifier_welcome":
    case "panelist_welcome":
    case "user_welcome":
      return ["add"];
    case "fee_payment":
      return ["fee_payment"];
    case "fee_reminder":
      return ["pay_pending_fee"];
    case "fee_overdue":
      return ["overdue", "alert"];
    default:
      return ["alert"];
  }
};

const defaultDataForAction = (actionKey) => {
  const common = ["{{name}}", "{{phone}}", "{{academy_name}}"];
  switch (String(actionKey || "").trim()) {
    case "add":
      return [...common, "{{batch}}", "{{roll_number}}", "{{password}}"];
    case "pay_pending_fee":
    case "fee_payment":
    case "overdue":
      return [
        ...common,
        "{{total_fee}}",
        "{{paid_fee}}",
        "{{pending_fee}}",
        "{{due_date}}",
      ];
    case "shift":
      return [...common, "{{batch}}", "{{class_time}}"];
    default:
      return common;
  }
};

/** Default action bindings for a legacy process. */
export const defaultActionBindingsForProcess = (processKey) => {
  const audiences = defaultAudiencesForAction(processKey);
  const role = audiences[0] || "students";
  return defaultActionsForProcess(processKey).map((action) => ({
    action,
    role,
    data: defaultDataForAction(action),
  }));
};

export const normalizeAudiences = (value, processKey, roleCatalogKeys = null) => {
  const raw = Array.isArray(value) ? value : value ? [value] : [];
  const cleaned = [
    ...new Set(
      raw
        .map((v) => String(v || "").trim())
        .filter((v) => isAudienceRoleKey(v, roleCatalogKeys))
    ),
  ];
  if (cleaned.length) return cleaned;
  return defaultAudiencesForAction(processKey);
};

export const normalizeEventActions = (value, processKey) => {
  const raw = Array.isArray(value) ? value : value ? [value] : [];
  const cleaned = [
    ...new Set(
      raw
        .map((v) => String(v || "").trim())
        .filter((v) => WHATSAPP_EVENT_ACTION_KEYS.includes(v))
    ),
  ];
  if (cleaned.length) return cleaned;
  return defaultActionsForProcess(processKey);
};

/** Normalize action bindings: action + role + data tags. */
export const normalizeActionBindings = (
  value,
  { processKey, audiences, roleCatalogKeys = null } = {}
) => {
  const fallbackRole =
    (Array.isArray(audiences) && audiences[0]) ||
    defaultAudiencesForAction(processKey)[0] ||
    "students";

  const raw = Array.isArray(value) ? value : [];
  const tagSet = new Set(
    (WHATSAPP_TEMPLATE_TAGS || []).map((t) => t.tag)
  );

  const cleaned = [];
  for (const row of raw) {
    if (!row || typeof row !== "object") continue;
    const action = String(row.action || "").trim();
    if (!WHATSAPP_EVENT_ACTION_KEYS.includes(action)) continue;
    const role = String(row.role || fallbackRole).trim();
    if (!isAudienceRoleKey(role, roleCatalogKeys)) continue;
    const data = [
      ...new Set(
        (Array.isArray(row.data) ? row.data : [])
          .map((d) => String(d || "").trim())
          .filter((d) => tagSet.has(d) || /^\{\{[a-z0-9_]+\}\}$/i.test(d))
      ),
    ];
    cleaned.push({
      action,
      role,
      data: data.length ? data : defaultDataForAction(action),
    });
  }

  if (cleaned.length) return cleaned;
  return defaultActionBindingsForProcess(processKey).map((b) => ({
    ...b,
    role: isAudienceRoleKey(b.role, roleCatalogKeys) ? b.role : fallbackRole,
  }));
};

/**
 * Map audience roles + action bindings → auto-send process key.
 */
export const deriveProcessFromAudienceActions = (audiences, actionsOrBindings) => {
  const audience = Array.isArray(audiences) ? audiences[0] : audiences;
  const list = Array.isArray(actionsOrBindings) ? actionsOrBindings : [];
  const actionKeys = list.map((item) =>
    typeof item === "string" ? item : item?.action
  );
  const has = (key) => actionKeys.includes(key);

  if (has("add")) {
    if (audience === "students") return "student_admission";
    if (audience === "qualifiers") return "qualifier_welcome";
    if (audience === "panelists") return "panelist_welcome";
    if (audience && /^[a-f\d]{24}$/i.test(String(audience))) {
      return roleProcessKey(audience);
    }
  }
  if (has("fee_payment")) return "fee_payment";
  if (has("pay_pending_fee")) return "fee_reminder";
  if (has("overdue")) return "fee_overdue";
  return "custom";
};

/** Event-action catalog for Templates UI. */
export const listWhatsAppActions = () =>
  WHATSAPP_EVENT_ACTIONS.map((a) => ({ ...a }));

/** Legacy process catalog (auto-send keys). */
export const listWhatsAppProcesses = () =>
  WHATSAPP_PROCESSES.map((p) => ({ ...p }));

/** @deprecated alias */
export const listWhatsAppRoleProcesses = async () => listWhatsAppProcesses();

export const isAllowedWhatsAppProcess = async (processKey) => {
  const key = String(processKey || "").trim();
  if (!key) return false;
  if (WHATSAPP_PROCESS_KEYS.includes(key)) return true;
  const roleId = parseRoleProcessId(key);
  if (!roleId) return false;
  const Role = (await import("../models/roles.js")).default;
  return Boolean(await Role.exists({ _id: roleId, managed: true }));
};

/** Tags available in LCA WhatsApp message templates. */
export const WHATSAPP_TEMPLATE_TAGS = [
  { tag: "{{name}}", label: "Name", sample: "Ali Khan" },
  { tag: "{{email}}", label: "Email", sample: "ali@example.com" },
  { tag: "{{role}}", label: "User role", sample: "Principal" },
  { tag: "{{phone}}", label: "Phone", sample: "03001234567" },
  { tag: "{{description}}", label: "Description / remarks", sample: "Senior interviewer" },
  { tag: "{{status}}", label: "Active / Inactive", sample: "Active" },
  { tag: "{{cnic}}", label: "CNIC", sample: "35202-1234567-1" },
  { tag: "{{css_pms_roll_no}}", label: "CSS/PMS Roll No", sample: "CSS-001" },
  { tag: "{{class_type}}", label: "Online / On Campus", sample: "On Campus" },
  { tag: "{{roll_number}}", label: "Roll number", sample: "CSS-001" },
  { tag: "{{batch}}", label: "Batch name", sample: "CSS Morning 2026" },
  { tag: "{{class_time}}", label: "Class time", sample: "9:00 AM – 1:00 PM" },
  { tag: "{{admission_date}}", label: "Admission date", sample: "30 Aug 2026" },
  { tag: "{{total_fee}}", label: "Total fee (after discount)", sample: "50,000" },
  { tag: "{{discount}}", label: "Discount amount", sample: "5,000" },
  { tag: "{{paid_fee}}", label: "Paid fee (total)", sample: "20,000" },
  { tag: "{{pending_fee}}", label: "Pending dues / remaining fee", sample: "30,000" },
  { tag: "{{pending_dues}}", label: "Pending dues (alias)", sample: "30,000" },
  { tag: "{{next_installment_date}}", label: "Next installment date", sample: "15 Sep 2026" },
  { tag: "{{nextInstallmentDate}}", label: "Next installment date (alias)", sample: "15 Sep 2026" },
  { tag: "{{due_date}}", label: "Overdue installment due date", sample: "20 Sep 2026" },
  { tag: "{{overdue_days}}", label: "Days overdue", sample: "3" },
  { tag: "{{overdue_amount}}", label: "Overdue amount", sample: "25,000" },
  { tag: "{{overdue_message}}", label: "Overdue summary line", sample: "Overdue by 3 days" },
  { tag: "{{amount_received}}", label: "Amount just received", sample: "10,000" },
  { tag: "{{payment_method}}", label: "Payment method", sample: "Cash" },
  { tag: "{{password}}", label: "Portal password", sample: "lca@123456" },
  { tag: "{{portal_url}}", label: "Portal URL", sample: "https://lca-portal.com" },
  { tag: "{{academy_name}}", label: "Academy name", sample: "Lahore CSS Academy" },
];

export const STUDENT_WELCOME_TEMPLATE_KEY = "student_welcome";
export const USER_WELCOME_TEMPLATE_KEY = "user_welcome";
export const PANELIST_WELCOME_TEMPLATE_KEY = "panelist_welcome";
export const QUALIFIER_WELCOME_TEMPLATE_KEY = "qualifier_welcome";
export const FEE_PAYMENT_TEMPLATE_KEY = "fee_payment_receipt";
export const FEE_REMINDER_TEMPLATE_KEY = "fee_reminder";
export const FEE_OVERDUE_TEMPLATE_KEY = "fee_overdue_reminder";

export const DEFAULT_STUDENT_WELCOME_BODY = `Assalam o Alaikum {{name}}!

Welcome to {{academy_name}}.

Your admission is confirmed. Please keep these details:

• Roll No: {{roll_number}}
• Batch: {{batch}}
• Class Time: {{class_time}}
• CNIC: {{cnic}}
• Phone: {{phone}}
• Admission Date: {{admission_date}}

Fee summary:
• Total Fee: Rs. {{total_fee}}
• Amount Paid: Rs. {{paid_fee}}
• Remaining: Rs. {{pending_fee}}
• Payment Method: {{payment_method}}

Portal login:
• Login: your phone number ({{phone}})
• Temporary Password: {{password}}
• Portal: {{portal_url}}

Please change your password after first login.
If you have any questions, reply to this WhatsApp message.

— {{academy_name}}`;

export const DEFAULT_USER_WELCOME_BODY = `Assalam o Alaikum {{name}}!

Welcome to {{academy_name}} Portal.

Your staff account has been created:

• Name: {{name}}
• Email: {{email}}
• Role: {{role}}
• Phone: {{phone}}

Portal login:
• Login: {{email}}
• Temporary Password: {{password}}
• Portal: {{portal_url}}

Please change your password after first login.
If you need help, reply to this WhatsApp message.

— {{academy_name}}`;

export const DEFAULT_PANELIST_WELCOME_BODY = `Assalam o Alaikum {{name}}!

Welcome to {{academy_name}}.

You have been added as an interview panelist.

Your details:
• Name: {{name}}
• Phone: {{phone}}
• Status: {{status}}
• About: {{description}}

We look forward to working with you.
If you have any questions, reply to this WhatsApp message.

— {{academy_name}}`;

export const DEFAULT_QUALIFIER_WELCOME_BODY = `Assalam o Alaikum {{name}}!

Welcome to {{academy_name}}.

You have been registered as a qualifier for interview.

Your details:
• Name: {{name}}
• Phone: {{phone}}
• CNIC: {{cnic}}
• CSS/PMS Roll No: {{css_pms_roll_no}}
• Mode: {{class_type}}
• Interview Batch: {{batch}}


Portal login:
• Login: your phone number ({{phone}})
• Temporary Password: {{password}}
• Portal: {{portal_url}}

Please change your password after first login.
We will contact you with further instructions.
If you have any questions, reply to this WhatsApp message.

— {{academy_name}}`;

export const DEFAULT_FEE_PAYMENT_BODY = `Assalam o Alaikum {{name}}!

We have received your fee payment at {{academy_name}}.

Payment details:
• Amount Received: Rs. {{amount_received}}
• Payment Method: {{payment_method}}
• Batch: {{batch}}
• Roll No: {{roll_number}}

Fee summary:
• Total Fee: Rs. {{total_fee}}
• Total Paid: Rs. {{paid_fee}}
• Remaining: Rs. {{pending_fee}}

Thank you.
— {{academy_name}}`;

export const DEFAULT_FEE_REMINDER_BODY = `Assalam o Alaikum {{name}}!

This is a reminder from {{academy_name}} Accounts regarding your pending dues.

• Total Fee: Rs. {{total_fee}}
• Paid Fee: Rs. {{paid_fee}}
• Pending Dues: Rs. {{pending_dues}}
• Next Installment Date: {{nextInstallmentDate}}

Clear your pending dues immediately. Late payment may result in your LCA account being stuck/blocked from all academy activities until dues are cleared.

— {{academy_name}} Accounts`;

export const DEFAULT_FEE_OVERDUE_BODY = `Assalam o Alaikum {{name}}!

*Fee Overdue*

{{name}} ({{batch}}) — Rs. {{overdue_amount}} is overdue by {{overdue_days}} day(s). Due date: {{due_date}}.

Due date: {{due_date}} · {{overdue_message}}

Please clear this overdue amount as soon as possible. Late payment may result in your LCA account being stuck/blocked from academy activities until dues are cleared.

If you have already paid, please share the payment proof with Accounts.

— {{academy_name}} Accounts`;

const formatTime12Hour = (value) => {
  if (value == null || value === "") return "";
  const raw = String(value).trim();
  const match = raw.match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (!match) return raw;

  let hours = Number(match[1]);
  const minutes = match[2];
  if (!Number.isFinite(hours) || hours < 0 || hours > 23) return raw;

  const suffix = hours >= 12 ? "PM" : "AM";
  hours = hours % 12;
  if (hours === 0) hours = 12;
  return `${hours}:${minutes} ${suffix}`;
};

export const formatClassTimeRange = (startTime, endTime) => {
  const start = formatTime12Hour(startTime);
  const end = formatTime12Hour(endTime);
  if (start && end) return `${start} – ${end}`;
  return start || end || "";
};

export const formatCurrencyPlain = (value) =>
  Number(value || 0).toLocaleString("en-PK", { maximumFractionDigits: 0 });

export const slugifyTemplateKey = (value) => {
  const slug = String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 48);
  return slug || `template_${Date.now()}`;
};

/** Convert local / intl phone to WhatsApp chat id digits (e.g. 92300...). */
export const toWhatsAppNumber = (phone) => {
  let digits = String(phone || "").replace(/\D/g, "");
  if (!digits) return "";

  if (digits.startsWith("00")) digits = digits.slice(2);

  // 92 0 3XXXXXXXXX — country code kept with the local leading 0
  if (digits.startsWith("920") && digits.length === 13) {
    digits = `92${digits.slice(3)}`;
  }

  if (digits.length === 11 && digits.startsWith("0")) {
    digits = `92${digits.slice(1)}`;
  }

  if (digits.length === 10 && digits.startsWith("3")) {
    digits = `92${digits}`;
  }

  return digits;
};

export const toWhatsAppChatId = (phone) => {
  const number = toWhatsAppNumber(phone);
  if (!number || number.length < 10) return null;
  return `${number}@c.us`;
};

export const renderWhatsAppTemplate = (body, vars = {}) => {
  let output = String(body || "");
  Object.entries(vars).forEach(([key, value]) => {
    const safe = value == null || value === "" ? "N/A" : String(value);
    const pattern = new RegExp(`\\{\\{\\s*${key}\\s*\\}\\}`, "gi");
    output = output.replace(pattern, safe);
  });
  return output.trim();
};

export const buildStudentTemplateVars = ({
  student,
  batch,
  password = "lca@123456",
  paymentMethod = "",
  amountReceived = null,
  nextInstallmentDate = null,
  dueDate = null,
  overdueDays = null,
  overdueAmount = null,
} = {}) => {
  const portalUrl = (
    process.env.FRONTEND_URL ||
    process.env.CLIENT_URL ||
    "https://lca-portal.com"
  ).replace(/\/$/, "");

  const classTime = formatClassTimeRange(
    batch?.class_start_time,
    batch?.class_end_time
  );

  const received =
    amountReceived != null
      ? formatCurrencyPlain(amountReceived)
      : formatCurrencyPlain(student?.paid_fee);

  const formatInstallmentDate = (raw) => {
    if (!raw) return "N/A";
    const parsed = moment(
      raw instanceof Date || typeof raw === "number" ? raw : String(raw)
    );
    return parsed.isValid() ? parsed.format("DD MMM YYYY") : String(raw);
  };

  const nextDate = formatInstallmentDate(
    nextInstallmentDate ?? student?.next_installment_date ?? student?.due_date
  );
  const pendingDues = formatCurrencyPlain(student?.pending_fee);
  const resolvedDueDate = formatInstallmentDate(
    dueDate ?? student?.due_date ?? nextInstallmentDate
  );
  const days =
    overdueDays != null && Number.isFinite(Number(overdueDays))
      ? Math.max(0, Number(overdueDays))
      : 0;
  const overdueAmt =
    overdueAmount != null
      ? formatCurrencyPlain(overdueAmount)
      : pendingDues;
  const overdueMessage =
    days <= 0
      ? "Not overdue"
      : days === 1
        ? "Overdue by 1 day"
        : `Overdue by ${days} days`;

  return {
    name: student?.name || "",
    phone: student?.phone || "",
    cnic: student?.cnic || "",
    roll_number: student?.roll_number || "",
    batch: batch?.name || "N/A",
    class_time: classTime || "N/A",
    admission_date: (() => {
      const raw = student?.admission_date;
      if (!raw) return moment().format("DD MMM YYYY");
      const parsed = moment(
        raw instanceof Date || typeof raw === "number"
          ? raw
          : String(raw)
      );
      return parsed.isValid()
        ? parsed.format("DD MMM YYYY")
        : moment().format("DD MMM YYYY");
    })(),
    total_fee: formatCurrencyPlain(student?.total_fee),
    paid_fee: formatCurrencyPlain(student?.paid_fee),
    pending_fee: pendingDues,
    pending_dues: pendingDues,
    next_installment_date: nextDate,
    nextInstallmentDate: nextDate,
    due_date: resolvedDueDate,
    overdue_days: String(days),
    overdue_amount: overdueAmt,
    overdue_message: overdueMessage,
    amount_received: received,
    payment_method:
      paymentMethod ||
      (Number(student?.paid_fee) > 0 ? "Paid" : "Pay Later"),
    password,
    portal_url: portalUrl,
    academy_name: "Lahore CSS Academy",
  };
};

/** @deprecated use buildStudentTemplateVars */
export const buildStudentWelcomeVars = buildStudentTemplateVars;

export const buildUserTemplateVars = ({ user, password = "lcaadmin@123456" } = {}) => {
  const portalUrl = (
    process.env.FRONTEND_URL ||
    process.env.CLIENT_URL ||
    "https://lca-portal.com"
  ).replace(/\/$/, "");

  return {
    name: user?.name || "",
    email: user?.email || "",
    phone: user?.phone || "",
    role: user?.role || "",
    password,
    portal_url: portalUrl,
    academy_name: "Lahore CSS Academy",
  };
};

export const buildPanelistTemplateVars = ({ panelist } = {}) => {
  const portalUrl = (
    process.env.FRONTEND_URL ||
    process.env.CLIENT_URL ||
    "https://lca-portal.com"
  ).replace(/\/$/, "");

  const isActive = panelist?.is_active !== false;

  return {
    name: panelist?.name || "",
    phone: panelist?.phone || "",
    description: panelist?.description || "",
    status: isActive ? "Active" : "Inactive",
    role: "Panelist",
    portal_url: portalUrl,
    academy_name: "Lahore CSS Academy",
  };
};

export const buildQualifierTemplateVars = ({
  qualifier,
  batch,
  password = "lca@123456",
  paymentMethod = "",
  amountReceived = null,
} = {}) => {
  const portalUrl = (
    process.env.FRONTEND_URL ||
    process.env.CLIENT_URL ||
    "https://lca-portal.com"
  ).replace(/\/$/, "");

  const isActive = qualifier?.is_active !== false;
  const batchName =
    batch?.name ||
    (typeof qualifier?.batch === "object" && qualifier?.batch?.name) ||
    "";

  const paid = Number(qualifier?.paid_fee) || 0;
  const discount = Number(qualifier?.discount_amount) || 0;
  const netFee = Number(qualifier?.total_fee) || 0;
  const batchFeeValue =
    Number(batch?.batch_fee) ||
    (typeof qualifier?.batch === "object" &&
      Number(qualifier?.batch?.batch_fee)) ||
    netFee + discount;
  const received =
    amountReceived != null
      ? formatCurrencyPlain(amountReceived)
      : formatCurrencyPlain(paid);

  return {
    name: qualifier?.name || "",
    phone: qualifier?.phone || "",
    cnic: qualifier?.cnic || "",
    css_pms_roll_no: qualifier?.css_pms_roll_no || "",
    roll_number: qualifier?.css_pms_roll_no || "",
    class_type: qualifier?.class_type || "",
    email: qualifier?.email || "",
    city: qualifier?.city || "",
    description: qualifier?.description || "",
    batch: batchName,
    status: isActive ? "Active" : "Inactive",
    role: "Qualifier",
    batch_fee: formatCurrencyPlain(batchFeeValue),
    discount: formatCurrencyPlain(discount),
    total_fee: formatCurrencyPlain(netFee),
    paid_fee: formatCurrencyPlain(paid),
    pending_fee: formatCurrencyPlain(qualifier?.pending_fee),
    amount_received: received,
    payment_method:
      paymentMethod ||
      qualifier?.payment_method ||
      (paid > 0 ? "Paid" : "Pay Later"),
    password,
    portal_url: portalUrl,
    academy_name: "Lahore CSS Academy",
  };
};

const SESSION_READY_STATUSES = new Set([
  "ready",
  "connected",
  "authenticated",
]);

const normalizeSessions = (payload) => {
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.data)) return payload.data;
  if (Array.isArray(payload?.sessions)) return payload.sessions;
  if (Array.isArray(payload?.data?.sessions)) return payload.data.sessions;
  if (Array.isArray(payload?.result)) return payload.result;
  if (payload && typeof payload === "object" && (payload.id || payload._id)) {
    return [payload];
  }
  return [];
};

const isSessionReady = (session) => {
  const status = String(session?.status || "").toLowerCase();
  if (!SESSION_READY_STATUSES.has(status)) return false;
  if (session?.engineLoaded === false) return false;
  return true;
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export const findReadyWhatsAppSession = async (options = {}) => {
  if (!isOpenWaConfigured()) return null;

  const { defaultSessionName } = getOpenWaConfig();
  const payload = await openWaRequest("GET", "/api/sessions", options);
  const sessions = normalizeSessions(payload);
  const ready = sessions.filter(isSessionReady);
  if (!ready.length) return null;

  const preferred =
    ready.find((s) => String(s.name || "") === defaultSessionName) || ready[0];
  return preferred;
};

const DEFAULT_TEMPLATES = [
  {
    key: STUDENT_WELCOME_TEMPLATE_KEY,
    name: "Student Welcome",
    process: "student_admission",
    description: "Sent automatically for new admission when a student is added.",
    body: DEFAULT_STUDENT_WELCOME_BODY,
  },
  {
    key: USER_WELCOME_TEMPLATE_KEY,
    name: "User Welcome",
    process: "user_welcome",
    description: "Sent automatically when a new staff/admin user is added.",
    body: DEFAULT_USER_WELCOME_BODY,
  },
  {
    key: PANELIST_WELCOME_TEMPLATE_KEY,
    name: "Panelist Welcome",
    process: "panelist_welcome",
    description: "Sent automatically when a new panelist is added.",
    body: DEFAULT_PANELIST_WELCOME_BODY,
  },
  {
    key: QUALIFIER_WELCOME_TEMPLATE_KEY,
    name: "Qualifier Welcome",
    process: "qualifier_welcome",
    description:
      "Sent automatically when a new qualifier is added (includes payment details).",
    body: DEFAULT_QUALIFIER_WELCOME_BODY,
  },
  {
    key: FEE_PAYMENT_TEMPLATE_KEY,
    name: "Fee Payment Receipt",
    process: "fee_payment",
    description: "Sent automatically when a fee payment is recorded.",
    body: DEFAULT_FEE_PAYMENT_BODY,
  },
  {
    key: FEE_REMINDER_TEMPLATE_KEY,
    name: "Pending Dues Reminder",
    process: "fee_reminder",
    description:
      "Strict reminder for students with pending dues (total, paid, pending, next installment).",
    body: DEFAULT_FEE_REMINDER_BODY,
  },
  {
    key: FEE_OVERDUE_TEMPLATE_KEY,
    name: "Fee Overdue Reminder",
    process: "fee_overdue",
    description:
      "WhatsApp alert for students whose installment due date has passed (matches Overdue notifications).",
    body: DEFAULT_FEE_OVERDUE_BODY,
  },
].map((def) => {
  const bindings = defaultActionBindingsForProcess(def.process);
  return {
    ...def,
    audiences: defaultAudiencesForAction(def.process),
    actions: bindings.map((b) => b.action),
    action_bindings: bindings,
  };
});

export const ensureDefaultWhatsAppTemplates = async () => {
  try {
    const { warmWhatsAppRoleActionCache } = await import("./whatsappRoleActions.js");
    await warmWhatsAppRoleActionCache();
  } catch {
    // continue with profile-code fallbacks
  }
  const results = [];
  const allowed = staffCommunication(accessContext.getStore());
  for (const def of DEFAULT_TEMPLATES) {
    if (allowed && !allowed.processes.includes(def.process)) continue;
    let existing = await WhatsAppTemplate.findOne({ key: def.key });
    if (!existing) {
      existing = await WhatsAppTemplate.create({
        ...def,
        is_active: true,
      });
    } else {
      let dirty = false;
      if (existing.process !== def.process) {
        existing.process = def.process;
        dirty = true;
      }
      if (!Array.isArray(existing.audiences) || !existing.audiences.length) {
        existing.audiences =
          def.audiences || defaultAudiencesForAction(def.process);
        dirty = true;
      }
      if (
        !Array.isArray(existing.action_bindings) ||
        !existing.action_bindings.length
      ) {
        existing.action_bindings =
          def.action_bindings || defaultActionBindingsForProcess(def.process);
        existing.actions = existing.action_bindings.map((b) => b.action);
        dirty = true;
      } else if (
        !Array.isArray(existing.actions) ||
        !existing.actions.length
      ) {
        existing.actions = existing.action_bindings.map((b) => b.action);
        dirty = true;
      }
      if (dirty) await existing.save();
    }
    results.push(existing);
  }

  return results;
};

/** Active template bound to a process (most recently updated wins). */
export const getActiveTemplateForProcess = async (processKey) => {
  await ensureDefaultWhatsAppTemplates();
  const process = String(processKey || "").trim();
  if (!process || process === "custom") return null;

  const active = await WhatsAppTemplate.findOne({
    process,
    is_active: true,
  })
    .sort({ updatedAt: -1 })
    .exec();

  return active || null;
};

const WHATSAPP_CHUNK_SIZE = 4000;

const splitWhatsAppMessage = (text) => {
  const message = String(text || "");
  if (message.length <= WHATSAPP_CHUNK_SIZE) return [message];

  const chunks = [];
  let remaining = message;
  while (remaining.length > WHATSAPP_CHUNK_SIZE) {
    let cut = remaining.lastIndexOf("\n", WHATSAPP_CHUNK_SIZE);
    if (cut < WHATSAPP_CHUNK_SIZE * 0.6) {
      cut = remaining.lastIndexOf(" ", WHATSAPP_CHUNK_SIZE);
    }
    if (cut < WHATSAPP_CHUNK_SIZE * 0.6) {
      cut = WHATSAPP_CHUNK_SIZE;
    }
    chunks.push(remaining.slice(0, cut).trimEnd());
    remaining = remaining.slice(cut).trimStart();
  }
  if (remaining) chunks.push(remaining);
  return chunks.filter(Boolean);
};

const isOpenWaPacingLimit = (error) => {
  const code = error?.data?.code || error?.data?.error?.code;
  const message = String(error?.message || error?.data?.message || "");
  return (
    error?.status === 429 &&
    (code === "SEND_PACING_LIMITED" ||
      /daily send allowance|send pacing/i.test(message))
  );
};

const openWaPacingMessage =
  "WhatsApp gateway send pacing is enabled on OpenWA (default 20 messages on day 1). LCA does not set this limit. On the OpenWA server set SEND_PACING_ENABLED=false and restart, or raise SEND_PACING_WARMUP_SCHEDULE.";

const sendTextWithRetry = async (sessionId, chatId, text, background = false) => {
  let lastError;
  const maxAttempts = background ? 1 : 3;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await openWaRequest(
        "POST",
        `/api/sessions/${sessionId}/messages/send-text`,
        {
          body: { chatId, text },
          timeoutMs: background ? 15000 : 45000,
        }
      );
    } catch (error) {
      lastError = error;
      if (isOpenWaPacingLimit(error)) throw error;
      const retryable = [409, 429, 504].includes(error.status);
      if (!retryable || attempt === maxAttempts) throw error;
      await sleep(1500 * attempt);
    }
  }
  throw lastError;
};

export const sendWhatsAppText = async ({ phone, text, sessionId, background = false } = {}) => {
  if (!isOpenWaConfigured()) {
    return { sent: false, skipped: true, reason: "OpenWA is not configured" };
  }

  const chatId = toWhatsAppChatId(phone);
  if (!chatId) {
    return {
      sent: false,
      skipped: true,
      reason: "Invalid contact number for WhatsApp",
    };
  }

  const message = String(text || "").trim();
  if (!message) {
    return { sent: false, skipped: true, reason: "Message body is empty" };
  }

  let session = null;
  if (sessionId) {
    session = await openWaRequest("GET", `/api/sessions/${sessionId}`, background ? { timeoutMs: 15000 } : {});
  } else {
    session = await findReadyWhatsAppSession(background ? { timeoutMs: 15000 } : {});
  }

  const id = session?.id || session?._id;
  if (!id || !isSessionReady(session)) {
    return {
      sent: false,
      skipped: true,
      reason: "No ready WhatsApp session. Connect WhatsApp first.",
    };
  }

  const chunks = splitWhatsAppMessage(message);
  try {
    const results = [];
    for (const chunk of chunks) {
      const result = await sendTextWithRetry(id, chatId, chunk, background);
      results.push(result);
    }

    return {
      sent: true,
      chatId,
      sessionId: id,
      sessionName: session?.name || "",
      parts: chunks.length,
      result: results[results.length - 1],
    };
  } catch (error) {
    if (isOpenWaPacingLimit(error)) {
      return {
        sent: false,
        skipped: true,
        reason: openWaPacingMessage,
      };
    }
    throw error;
  }
};

/** Render template and queue WhatsApp (10s gap). Set immediate=true to send now. */
export const sendWhatsAppForProcess = async ({
  process,
  phone,
  vars = {},
  recipient_name = "",
  source = "auto",
  batch = null,
  batch_name = "",
  recipient_type = "",
  recipient_id = null,
  campaign_id = "",
  created_by = null,
  created_by_name = "",
  immediate = false,
  background = false,
  historyId = null,
} = {}) => {
  try {
    const processKey = String(process || "").trim();
    if (!processKey || processKey === "custom") {
      return {
        sent: false,
        queued: false,
        skipped: true,
        reason: "Custom templates are not sent automatically",
      };
    }

    const template = await getActiveTemplateForProcess(processKey);
    if (!template?.body) {
      return {
        sent: false,
        queued: false,
        skipped: true,
        reason: `No active WhatsApp template for process "${processKey}"`,
      };
    }

    const text = renderWhatsAppTemplate(template.body, vars);

    if (immediate) {
      let history;
      if (background && historyId) {
        const { default: Message } = await import('../models/whatsappQueuedMessage.js');
        history = await Message.findOneAndUpdate({ _id: historyId }, { $setOnInsert: {
          managed_by: 'creation', phone, message: vars.password ? text.split(String(vars.password)).join('[redacted]') : text,
          status: 'sending', recipient_name, source, process: processKey, template_key: template.key,
          template_name: template.name, batch, batch_name, recipient_type, recipient_id, campaign_id,
          created_by, created_by_name,
        } }, { upsert: true, new: true, runValidators: true });
        if (history.status === 'sent') return { sent: true, replayed: true };
        if (history.status === 'cancelled') return { sent: false, skipped: true, reason: 'Cancelled' };
        history.status = 'sending';
        await history.save();
      }
      let outcome;
      try {
        outcome = await sendWhatsAppText({ phone, text, background });
      } catch (error) {
        if (history) { history.status = 'failed'; history.error = 'Send failed; retry from the record processing panel'; await history.save(); }
        throw error;
      }
      if (history) {
        history.status = outcome.sent ? 'sent' : 'failed';
        history.sent_at = outcome.sent ? new Date() : null;
        history.error = outcome.sent ? '' : 'Send skipped or unavailable; inspect record processing status';
        await history.save();
      }
      return {
        ...outcome,
        queued: false,
        process: processKey,
        template_key: template.key,
        template_name: template.name,
        preview: text.slice(0, 180),
      };
    }

    // Default: add to WA Queue (one message every ~10 seconds)
    const { enqueueWhatsAppMessage } = await import("./whatsappQueue.js");
    const outcome = await enqueueWhatsAppMessage({
      phone,
      message: text,
      recipient_name: recipient_name || vars?.name || "",
      source: source || processKey,
      process: processKey,
      template_key: template.key,
      template_name: template.name,
      batch,
      batch_name:
        batch_name ||
        (typeof batch === "object" && batch?.name ? batch.name : "") ||
        vars?.batch ||
        "",
      recipient_type,
      recipient_id,
      campaign_id,
      created_by,
      created_by_name,
    });

    return {
      ...outcome,
      sent: false,
      process: processKey,
      template_key: template.key,
      template_name: template.name,
      preview: text.slice(0, 180),
    };
  } catch (error) {
    console.error(`WhatsApp process "${process}" failed:`, error.message);
    return {
      sent: false,
      queued: false,
      process,
      error: error.message || "Failed to queue WhatsApp message",
    };
  }
};

export const sendStudentWelcomeWhatsApp = async ({
  immediate = false,
  background = false,
  historyId = null,
  student,
  batch,
  password,
  paymentMethod,
  campaign_id = "",
  created_by = null,
  created_by_name = "",
} = {}) => {
  const vars = buildStudentTemplateVars({
    student,
    batch,
    password,
    paymentMethod,
    amountReceived: student?.paid_fee,
  });
  return sendWhatsAppForProcess({
    process: "student_admission",
    immediate,
    background,
    historyId,
    phone: student?.phone,
    vars,
    recipient_name: student?.name || "",
    source: "student_add",
    batch: batch?._id || student?.batch || null,
    batch_name: batch?.name || "",
    recipient_type: "student",
    recipient_id: student?._id || null,
    campaign_id,
    created_by,
    created_by_name,
  });
};

export const sendUserWelcomeWhatsApp = async ({
  immediate = false,
  background = false,
  historyId = null,
  user,
  password,
  campaign_id = "",
  created_by = null,
  created_by_name = "",
} = {}) => {
  const vars = buildUserTemplateVars({ user, password });
  const processCandidates = [];

  try {
    const AccessAssignment = (await import("../models/accessAssignment.js"))
      .default;
    const roleIds = await AccessAssignment.distinct("role", {
      user: user?._id,
      revokedAt: null,
      $or: [{ expiresAt: null }, { expiresAt: { $gt: new Date() } }],
    });
    for (const roleId of roleIds || []) {
      processCandidates.push(roleProcessKey(roleId));
    }
  } catch {
    // Access assignments may be unavailable; fall back below.
  }

  if (user?.accessOnboardingRole) {
    processCandidates.push(roleProcessKey(user.accessOnboardingRole));
  }

  const roleName = String(user?.role || "").trim();
  if (roleName) {
    try {
      const Role = (await import("../models/roles.js")).default;
      const matched = await Role.findOne({
        managed: true,
        active: true,
        name: new RegExp(`^${roleName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i"),
      })
        .select("_id")
        .lean();
      if (matched?._id) processCandidates.push(roleProcessKey(matched._id));
    } catch {
      // ignore
    }
  }

  processCandidates.push("user_welcome");

  const uniqueCandidates = [...new Set(processCandidates.filter(Boolean))];
  let processKey = "user_welcome";
  for (const candidate of uniqueCandidates) {
    const active = await getActiveTemplateForProcess(candidate);
    if (active?.body) {
      processKey = candidate;
      break;
    }
  }

  return sendWhatsAppForProcess({
    process: processKey,
    immediate,
    background,
    historyId,
    phone: user?.phone,
    vars,
    recipient_name: user?.name || "",
    source: "user_add",
    recipient_type: "user",
    recipient_id: user?._id || null,
    campaign_id,
    created_by,
    created_by_name,
  });
};

export const sendPanelistWelcomeWhatsApp = async ({
  panelist,
  campaign_id = "",
  created_by = null,
  created_by_name = "",
} = {}) => {
  const vars = buildPanelistTemplateVars({ panelist });
  return sendWhatsAppForProcess({
    process: "panelist_welcome",
    phone: panelist?.phone,
    vars,
    recipient_name: panelist?.name || "",
    source: "panelist_add",
    recipient_type: "panelist",
    recipient_id: panelist?._id || null,
    campaign_id,
    created_by,
    created_by_name,
  });
};

export const sendQualifierWelcomeWhatsApp = async ({
  qualifier,
  batch,
  password,
  paymentMethod,
  amountReceived,
  campaign_id = "",
  source = "qualifier_add",
  created_by = null,
  created_by_name = "",
} = {}) => {
  const vars = buildQualifierTemplateVars({
    qualifier,
    batch,
    password,
    paymentMethod,
    amountReceived,
  });
  const batchDoc =
    batch ||
    (typeof qualifier?.batch === "object" ? qualifier.batch : null);
  return sendWhatsAppForProcess({
    process: "qualifier_welcome",
    phone: qualifier?.phone,
    vars,
    recipient_name: qualifier?.name || "",
    source,
    batch: batchDoc?._id || qualifier?.batch || null,
    batch_name: batchDoc?.name || "",
    recipient_type: "qualifier",
    recipient_id: qualifier?._id || null,
    campaign_id,
    created_by,
    created_by_name,
  });
};

export const sendFeePaymentWhatsApp = async ({
  student,
  batch,
  paymentMethod,
  amountReceived,
  campaign_id = "",
  created_by = null,
  created_by_name = "",
} = {}) => {
  const vars = buildStudentTemplateVars({
    student,
    batch,
    paymentMethod,
    amountReceived,
  });
  return sendWhatsAppForProcess({
    process: "fee_payment",
    phone: student?.phone,
    vars,
    recipient_name: student?.name || "",
    source: "fee_payment",
    batch: batch?._id || student?.batch || null,
    batch_name: batch?.name || "",
    recipient_type: "student",
    recipient_id: student?._id || null,
    campaign_id,
    created_by,
    created_by_name,
  });
};

export default {
  WHATSAPP_PROCESSES,
  WHATSAPP_AUDIENCES,
  WHATSAPP_PEOPLE_ROLES,
  WHATSAPP_EVENT_ACTIONS,
  WHATSAPP_TEMPLATE_TAGS,
  STUDENT_WELCOME_TEMPLATE_KEY,
  USER_WELCOME_TEMPLATE_KEY,
  PANELIST_WELCOME_TEMPLATE_KEY,
  QUALIFIER_WELCOME_TEMPLATE_KEY,
  FEE_PAYMENT_TEMPLATE_KEY,
  FEE_REMINDER_TEMPLATE_KEY,
  FEE_OVERDUE_TEMPLATE_KEY,
  listWhatsAppActions,
  listWhatsAppProcesses,
  listWhatsAppRoleProcesses,
  listWhatsAppAudienceRoles,
  defaultAudiencesForAction,
  defaultActionsForProcess,
  defaultActionBindingsForProcess,
  normalizeAudiences,
  normalizeEventActions,
  normalizeActionBindings,
  deriveProcessFromAudienceActions,
  isAllowedWhatsAppProcess,
  roleProcessKey,
  ensureDefaultWhatsAppTemplates,
  getActiveTemplateForProcess,
  renderWhatsAppTemplate,
  buildStudentTemplateVars,
  buildUserTemplateVars,
  buildPanelistTemplateVars,
  buildQualifierTemplateVars,
  sendWhatsAppForProcess,
  sendStudentWelcomeWhatsApp,
  sendUserWelcomeWhatsApp,
  sendPanelistWelcomeWhatsApp,
  sendQualifierWelcomeWhatsApp,
  sendFeePaymentWhatsApp,
  sendWhatsAppText,
  slugifyTemplateKey,
};
