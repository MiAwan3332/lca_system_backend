import mongoose from "mongoose";
import Role from "../models/roles.js";
import {
  addActionToRole,
  addWhatsAppRoleAction,
  ensureWhatsAppRoleActionDefaults,
  getWhatsAppActionCatalog,
  listWhatsAppRoleActionConfigs,
  removeActionFromRole,
  removeWhatsAppRoleAction,
  updateWhatsAppRoleAction,
} from "../utils/whatsappRoleActions.js";

const badId = (id) => !mongoose.isValidObjectId(id);

/** List role-action configs, action catalog, and managed roles available to add. */
export const listWhatsAppRoleActions = async (_req, res) => {
  try {
    await ensureWhatsAppRoleActionDefaults();
    const configs = await listWhatsAppRoleActionConfigs();
    const configuredIds = new Set(configs.map((c) => c.roleId));
    const roles = await Role.find({ managed: true, active: true })
      .select("_id name code description")
      .sort({ name: 1 })
      .lean();

    res.status(200).json({
      configs,
      actions: getWhatsAppActionCatalog(),
      roles: roles.map((r) => ({
        ...r,
        configured: configuredIds.has(String(r._id)),
      })),
      availableRoles: roles.filter((r) => !configuredIds.has(String(r._id))),
    });
  } catch (error) {
    res.status(error.status || 500).json({ message: error.message });
  }
};

/** Add a managed role to WhatsApp action management. */
export const createWhatsAppRoleAction = async (req, res) => {
  try {
    const roleId = req.body?.roleId || req.body?.role;
    if (badId(roleId)) {
      return res.status(400).json({ message: "Valid roleId is required" });
    }
    const row = await addWhatsAppRoleAction(roleId, {
      actions: req.body?.actions,
      savedTemplatesOnly: req.body?.savedTemplatesOnly,
    });
    const configs = await listWhatsAppRoleActionConfigs();
    res.status(201).json({
      message: "Role added to WhatsApp management",
      config: configs.find((c) => c.roleId === String(row.role)) || row,
      configs,
      actions: getWhatsAppActionCatalog(),
    });
  } catch (error) {
    res.status(error.status || 500).json({ message: error.message });
  }
};

/** Replace actions / savedTemplatesOnly for a role. */
export const putWhatsAppRoleAction = async (req, res) => {
  try {
    const { roleId } = req.params;
    if (badId(roleId)) {
      return res.status(400).json({ message: "Invalid role id" });
    }
    await updateWhatsAppRoleAction(roleId, {
      actions: req.body?.actions,
      savedTemplatesOnly: req.body?.savedTemplatesOnly,
    });
    const configs = await listWhatsAppRoleActionConfigs();
    res.status(200).json({
      message: "WhatsApp role actions updated",
      config: configs.find((c) => c.roleId === String(roleId)),
      configs,
      actions: getWhatsAppActionCatalog(),
    });
  } catch (error) {
    res.status(error.status || 500).json({ message: error.message });
  }
};

/** Add one action to a role. */
export const postWhatsAppRoleActionItem = async (req, res) => {
  try {
    const { roleId } = req.params;
    if (badId(roleId)) {
      return res.status(400).json({ message: "Invalid role id" });
    }
    const action = req.body?.action || req.body?.key;
    await addActionToRole(roleId, action);
    const configs = await listWhatsAppRoleActionConfigs();
    res.status(200).json({
      message: "Action added",
      config: configs.find((c) => c.roleId === String(roleId)),
      configs,
      actions: getWhatsAppActionCatalog(),
    });
  } catch (error) {
    res.status(error.status || 500).json({ message: error.message });
  }
};

/** Remove one action from a role. */
export const deleteWhatsAppRoleActionItem = async (req, res) => {
  try {
    const { roleId, action } = req.params;
    if (badId(roleId)) {
      return res.status(400).json({ message: "Invalid role id" });
    }
    await removeActionFromRole(roleId, decodeURIComponent(action));
    const configs = await listWhatsAppRoleActionConfigs();
    res.status(200).json({
      message: "Action removed",
      config: configs.find((c) => c.roleId === String(roleId)),
      configs,
      actions: getWhatsAppActionCatalog(),
    });
  } catch (error) {
    res.status(error.status || 500).json({ message: error.message });
  }
};

/** Remove a role from WhatsApp management. */
export const deleteWhatsAppRoleAction = async (req, res) => {
  try {
    const { roleId } = req.params;
    if (badId(roleId)) {
      return res.status(400).json({ message: "Invalid role id" });
    }
    await removeWhatsAppRoleAction(roleId);
    const configs = await listWhatsAppRoleActionConfigs();
    const roles = await Role.find({ managed: true, active: true })
      .select("_id name code description")
      .sort({ name: 1 })
      .lean();
    const configuredIds = new Set(configs.map((c) => c.roleId));
    res.status(200).json({
      message: "Role removed from WhatsApp management",
      configs,
      actions: getWhatsAppActionCatalog(),
      availableRoles: roles.filter((r) => !configuredIds.has(String(r._id))),
    });
  } catch (error) {
    res.status(error.status || 500).json({ message: error.message });
  }
};
