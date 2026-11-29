import LoginPageForm from "./login-form";

export const dynamic = "force-dynamic";

export default function LoginPage() {
  return <LoginPageForm
    keycloakEnabled={!!(process.env.KEYCLOAK_ISSUER?.trim() && process.env.KEYCLOAK_CLIENT_SECRET?.trim())}
    signUpEnabled={process.env.DISABLE_PASSWORD_SIGNUP !== "true"}
  />;
}
