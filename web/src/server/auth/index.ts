import "server-only";
import NextAuth, { type DefaultSession } from "next-auth";
import Credentials from "next-auth/providers/credentials";
import { eq } from "drizzle-orm";
import { getServerEnv } from "@/env";
import { loginSchema } from "@/lib/domain/schemas";
import { getDb, schema } from "@/server/db";
import { verifyPassword } from "./password";

export { hashPassword, verifyPassword } from "./password";

declare module "next-auth" {
  interface Session {
    user: {
      id: string;
      email: string;
      name: string;
      role: string;
    } & DefaultSession["user"];
  }

  interface User {
    id: string;
    email: string;
    name: string;
    role: string;
  }
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  secret: getServerEnv().AUTH_SECRET,
  trustHost: true,
  session: {
    strategy: "jwt",
    maxAge: 60 * 60 * 24 * 7, // 7 days
  },
  pages: {
    signIn: "/login",
  },
  providers: [
    Credentials({
      name: "Email and Password",
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
      },
      async authorize(rawCredentials) {
        const parsed = loginSchema.safeParse(rawCredentials);
        if (!parsed.success) return null;

        const db = getDb();
        const account = await db.query.accounts.findFirst({
          where: eq(schema.accounts.email, parsed.data.email),
        });

        if (!account) return null;

        const valid = await verifyPassword(parsed.data.password, account.passwordHash);
        if (!valid) return null;

        return {
          id: account.id,
          email: account.email,
          name: account.displayName,
          role: account.role,
        };
      },
    }),
  ],
  callbacks: {
    jwt({ token, user }) {
      if (user) {
        token.sub = user.id;
        token.email = user.email;
        token.name = user.name;
        token.role = user.role;
      }
      return token;
    },
    session({ session, token }) {
      if (session.user && token.sub) {
        session.user.id = token.sub;
        session.user.email = typeof token.email === "string" ? token.email : "";
        session.user.name = typeof token.name === "string" ? token.name : "";
        session.user.role = typeof token.role === "string" ? token.role : "PATIENT";
      }
      return session;
    },
  },
});
