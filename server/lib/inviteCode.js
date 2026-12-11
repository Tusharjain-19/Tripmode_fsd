import { customAlphabet } from "nanoid";

// Unambiguous 8-char uppercase alphabet (~1.1 trillion combinations, excludes 0/O/1/I)
export const generateInviteCode = customAlphabet("ABCDEFGHJKLMNPQRSTUVWXYZ23456789", 8);
export const generateGuestId = customAlphabet("abcdefghijklmnopqrstuvwxyz0123456789", 16);
