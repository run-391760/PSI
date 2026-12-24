/** Public site details shown on the About, Privacy Policy and Contact pages and in the footer. */
export const SITE = {
  product: "Nerve Signal",
  operator: "Parul University",
  team: "Online Reputation Management (ORM) team",
  email: process.env.CONTACT_EMAIL || "orm@paruluniversity.ac.in",
  address: ["Parul University", "P.O. Limda, Ta. Waghodia", "Vadodara, Gujarat 391760", "India"],
  website: "https://paruluniversity.ac.in",
  policyUpdated: "23 December 2026",
} as const;

export const FOOTER_LINKS = [
  { href: "/about", label: "About" },
  { href: "/privacy", label: "Privacy Policy" },
  { href: "/terms", label: "Terms of Service" },
  { href: "/data-deletion", label: "Data deletion" },
  { href: "/contact", label: "Contact Us" },
] as const;
