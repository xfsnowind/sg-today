export const SOCIAL_LINKS = [
  {
    label: "Instagram",
    href: "https://www.instagram.com/sgtodaysg/",
  },
  {
    label: "Facebook",
    href: "https://www.facebook.com/profile.php?id=61589266501043",
  },
  {
    label: "小红书",
    href: "https://www.xiaohongshu.com/user/profile/6990235d000000002101375b",
  },
] as const;

export type SocialLink = (typeof SOCIAL_LINKS)[number];
