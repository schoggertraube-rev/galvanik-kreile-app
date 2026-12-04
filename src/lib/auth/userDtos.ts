import type { AppRole } from "@/lib/auth/authorizationContract";

export type StartUserDto = {
  loginHandle: string;
  fullName: string;
  shortCode?: string | null;
  designation: string;
  role: AppRole;
  emailLoginAvailable: boolean;
};

export type AdminUserDto = {
  id: string;
  email: string | null;
  fullName: string;
  role: string;
  active: boolean;
  location: string | null;
  language: string | null;
};

export function deriveUserInitials(fullName: string): string {
  const normalized = fullName.trim();
  if (!normalized) return "?";

  const parts = normalized.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }

  return normalized.slice(0, 2).toUpperCase();
}

export function toAdminUserDto(user: AdminUserDto): AdminUserDto {
  return {
    id: user.id,
    email: user.email,
    fullName: user.fullName,
    role: user.role,
    active: user.active,
    location: user.location,
    language: user.language,
  };
}
