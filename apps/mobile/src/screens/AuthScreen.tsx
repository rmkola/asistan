import React, { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Banner, Button, Card, Input } from '../components/ui';
import { supabase } from '../lib/supabase';
import { colors, spacing } from '../theme';

function normalizePhone(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.startsWith('90') && digits.length === 12) return `+${digits}`;
  if (digits.startsWith('0') && digits.length === 11) return `+9${digits}`;
  if (digits.length === 10) return `+90${digits}`;
  return `+${digits}`;
}

export function AuthScreen() {
  const [mode, setMode] = useState<'phone' | 'email'>('phone');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  async function sendCode() {
    setError(null);
    setInfo(null);
    setBusy(true);
    try {
      if (mode === 'phone') {
        const normalized = normalizePhone(phone);
        if (normalized.length < 12) throw new Error('Telefon numarasini 05xx xxx xx xx seklinde girin.');
        const { error: err } = await supabase.auth.signInWithOtp({ phone: normalized });
        if (err) throw err;
        setInfo('Dogulama kodu gonderildi.');
      } else {
        if (!email.includes('@')) throw new Error('Gecerli bir e-posta girin.');
        const { error: err } = await supabase.auth.signInWithOtp({
          email: email.trim(),
          options: { shouldCreateUser: true, emailRedirectTo: 'asistan://login-callback' },
        });
        if (err) throw err;
        setInfo('Giris baglantisi e-postaniza gonderildi. E-postadaki baglantiya tiklayin (uygulama otomatik acilir). Kod da geldiyse asagiya girebilirsiniz.');
      }
      setSent(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Kod gonderilemedi.');
    } finally {
      setBusy(false);
    }
  }

  async function verify() {
    setError(null);
    setBusy(true);
    try {
      if (code.trim().length < 6) throw new Error('E-postadaki baglantiya tiklayin veya gelen kodu girin.');
      const payload =
        mode === 'phone'
          ? { phone: normalizePhone(phone), token: code.trim(), type: 'sms' as const }
          : { email: email.trim(), token: code.trim(), type: 'email' as const };
      const { error: err } = await supabase.auth.verifyOtp(payload);
      if (err) throw err;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Kod dogrulanamadi.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <SafeAreaView style={styles.safe}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
          <View style={styles.hero}>
            <Text style={styles.logo}>Asistan</Text>
            <Text style={styles.tagline}>Konus, kaydetsin. Veresiye, satis, stok ve odemeler cebinde.</Text>
          </View>

          <Card>
            <View style={styles.modeRow}>
              <Button title="Telefon" variant={mode === 'phone' ? 'secondary' : 'ghost'} onPress={() => { setMode('phone'); setSent(false); setError(null); }} small style={{ flex: 1 }} />
              <Button title="E-posta" variant={mode === 'email' ? 'secondary' : 'ghost'} onPress={() => { setMode('email'); setSent(false); setError(null); }} small style={{ flex: 1 }} />
            </View>

            {error ? <Banner kind="danger" text={error} /> : null}
            {info ? <Banner kind="success" text={info} /> : null}

            {!sent ? (
              <>
                {mode === 'phone' ? (
                  <Input
                    label="Telefon numarasi"
                    value={phone}
                    onChangeText={setPhone}
                    placeholder="0532 123 45 67"
                    keyboardType="phone-pad"
                    autoComplete="tel"
                  />
                ) : (
                  <Input
                    label="E-posta"
                    value={email}
                    onChangeText={setEmail}
                    placeholder="ornek@eposta.com"
                    keyboardType="email-address"
                    autoCapitalize="none"
                  />
                )}
                <Button title="Kod gonder" onPress={sendCode} loading={busy} />
              </>
            ) : (
              <>
                <Input
                  label="Dogrulama kodu (geldiyse)"
                  value={code}
                  onChangeText={setCode}
                  placeholder="123456"
                  keyboardType="number-pad"
                  maxLength={8}
                />
                <Button title="Giris yap" onPress={verify} loading={busy} />
                <View style={{ height: spacing(2) }} />
                <Button title="Numarayi/e-postayi degistir" variant="ghost" onPress={() => { setSent(false); setCode(''); setInfo(null); }} small />
              </>
            )}
          </Card>

          <Text style={styles.footnote}>
            Giris yaptiginizda Asistan KVKK aydinlatma metnini ve kullanim kosullarini kabul etmis olursunuz.
          </Text>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.bg },
  container: { flexGrow: 1, justifyContent: 'center', padding: spacing(5) },
  hero: { alignItems: 'center', marginBottom: spacing(8) },
  logo: { fontSize: 36, fontWeight: '800', color: colors.primary, letterSpacing: -0.5 },
  tagline: { fontSize: 15, color: colors.muted, textAlign: 'center', marginTop: spacing(2), lineHeight: 22 },
  modeRow: { flexDirection: 'row', gap: spacing(2), marginBottom: spacing(4) },
  footnote: { fontSize: 12, color: colors.muted, textAlign: 'center', marginTop: spacing(5), lineHeight: 18 },
});
