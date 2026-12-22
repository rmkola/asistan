import React, { useState } from 'react';
import { ScrollView, StyleSheet, Text } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Banner, Button, Card, Input } from '../components/ui';
import { createTenant } from '../lib/api';
import { supabase } from '../lib/supabase';
import { colors, spacing } from '../theme';

export function SetupScreen({ onCreated }: { onCreated: () => void }) {
  const [businessName, setBusinessName] = useState('');
  const [fullName, setFullName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setError(null);
    if (businessName.trim().length < 2) {
      setError('Isletme adini girin.');
      return;
    }
    setBusy(true);
    try {
      await createTenant(businessName.trim(), fullName.trim() || undefined);
      onCreated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Isletme olusturulamadi.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
        <Text style={styles.title}>Isletmeni tanimlayalim</Text>
        <Text style={styles.subtitle}>
          Bu bilgiler fislerde, raporlarda ve asistan yanitlarinda kullanilir. Sonradan web panelden degistirebilirsiniz.
        </Text>
        <Card>
          {error ? <Banner kind="danger" text={error} /> : null}
          <Input label="Isletme adi" value={businessName} onChangeText={setBusinessName} placeholder="Ornek: Kola Oto Tamir" />
          <Input label="Adiniz Soyadiniz" value={fullName} onChangeText={setFullName} placeholder="Ornek: Ramazan Kola" />
          <Button title="Isletmeyi olustur" onPress={submit} loading={busy} />
        </Card>
        <Button title="Cikis yap" variant="ghost" onPress={() => supabase.auth.signOut()} small />
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.bg },
  container: { flexGrow: 1, justifyContent: 'center', padding: spacing(5) },
  title: { fontSize: 24, fontWeight: '800', color: colors.text, marginBottom: spacing(2) },
  subtitle: { fontSize: 14, color: colors.muted, lineHeight: 21, marginBottom: spacing(5) },
});
