import mongoose from "mongoose";

/**
 * audiences        = roles this template is for (role ids / people roles)
 * action_bindings  = [{ action, role, data[] }] — which action, for which role, with which data
 * actions          = denormalized action keys from bindings
 * process          = auto-send key (kept for send pipeline)
 */
const actionBindingSchema = new mongoose.Schema(
  {
    action: { type: String, required: true, trim: true },
    role: { type: String, required: true, trim: true },
    data: { type: [String], default: [] },
  },
  { _id: false }
);

const whatsappTemplateSchema = mongoose.Schema(
  {
    key: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      index: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
    },
    description: {
      type: String,
      default: "",
      trim: true,
    },
    process: {
      type: String,
      required: true,
      default: "custom",
      trim: true,
      index: true,
    },
    audiences: {
      type: [String],
      default: [],
    },
    actions: {
      type: [String],
      default: [],
    },
    action_bindings: {
      type: [actionBindingSchema],
      default: [],
    },
    body: {
      type: String,
      required: true,
      trim: true,
    },
    is_active: {
      type: Boolean,
      default: true,
    },
    updated_by: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
  },
  { timestamps: true }
);

const WhatsAppTemplate = mongoose.model(
  "WhatsAppTemplate",
  whatsappTemplateSchema
);

export default WhatsAppTemplate;
