import mongoose from "mongoose";

/**
 * Per-role WhatsApp action allowlist.
 * actions: process keys from WHATSAPP_PROCESSES (student_admission, fee_payment, …)
 */
const whatsappRoleActionSchema = mongoose.Schema(
  {
    role: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Role",
      required: true,
      unique: true,
      index: true,
    },
    actions: {
      type: [String],
      default: [],
    },
    savedTemplatesOnly: {
      type: Boolean,
      default: true,
    },
  },
  { timestamps: true }
);

const WhatsAppRoleAction = mongoose.model(
  "WhatsAppRoleAction",
  whatsappRoleActionSchema
);

export default WhatsAppRoleAction;
