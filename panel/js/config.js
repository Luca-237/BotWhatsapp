// =====================================================================
//  Conexión con Supabase. Estos valores son PÚBLICOS (van en el navegador
//  de todos modos): lo que protege los datos son los permisos de la base.
//  La clave "secret" NUNCA va acá.
// =====================================================================
window.BW_CONFIG = {
  supabaseUrl: "https://jaovfqzqdikcjdtsjrbi.supabase.co",   // proyecto del bot (sa-east-1)
  supabaseKey: "sb_publishable_ZN05lG4Ov419c3HHa6mfVA_7IAYd9QJ",   // clave "publishable" (Project Settings → API Keys)
  // Cuenta Cindy (Clerk): clave publicable (pk_test_... / pk_live_...), no es secreta.
  // La bandeja entra SOLO con la cuenta Cindy.
  clerkPublishableKey: "pk_test_bmljZS1hcmFjaG5pZC04ODY0LmNsZXJrLmFjY291bnRzLmRldiQ",
  // Cada cuántos segundos se repite el sonido mientras haya charlas sin tomar
  repetirAlertaSeg: 45,
};
