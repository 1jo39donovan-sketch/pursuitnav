// Asked once, on Session, never over the map: may this phone's counts go into
// totals shown to other organisations? The law wants a yes for that, given by
// the person (README, "Usage data"). Neither button stands out more than the other.
import { useCallback, useState } from "react";
import { Text, View } from "react-native";
import { useFocusEffect } from "expo-router";

import { useTextStyles } from "../textSize";
import { answerEvidence, askEvidence } from "../usage/usage";
import { Button } from "./Button";
import { settingsStyles as baseStyles } from "./SettingsSection";

export function EvidenceQuestion() {
  const styles = useTextStyles(baseStyles);
  const [ask, setAsk] = useState(askEvidence);
  // Answered, or counting switched off, in Account meanwhile.
  useFocusEffect(useCallback(() => setAsk(askEvidence()), []));
  if (!ask) return null;
  const answer = (yes: boolean) => {
    answerEvidence(yes);
    setAsk(false);
  };
  return (
    <View style={styles.questionCard}>
      <Text style={styles.placeName}>Can we include your anonymous counts in totals we show emergency services?</Text>
      <Text style={styles.placeMeta}>
        How often things like drives and EMERs are used, never fewer than 10 phones together. Change it any time in
        Account.
      </Text>
      <View style={styles.toggleRow}>
        <Button label="No" onPress={() => answer(false)} style={styles.placeText} />
        <Button label="Yes" onPress={() => answer(true)} style={styles.placeText} />
      </View>
    </View>
  );
}
