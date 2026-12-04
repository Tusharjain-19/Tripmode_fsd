import { customAlphabet } from "nanoid";

// Unambiguous 6-char uppercase alphabet (excludes 0/O/1/I)
export const generateInviteCode = customAlphabet("ABCDEFGHJKLMNPQRSTUVWXYZ23456789", 6);
export const generateGuestId = customAlphabet("abcdefghijklmnopqrstuvwxyz0123456789", 16);
