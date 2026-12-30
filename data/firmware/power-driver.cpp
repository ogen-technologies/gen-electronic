// Gen Electronic · Carte de commande de puissance
// ESP32 DevKitC / Arduino-ESP32 3.x
// PWM : GPIO23 · NTC : GPIO34 · logique alimentée par USB
#include <Arduino.h>

constexpr uint8_t POWER_PIN = 23;
constexpr uint8_t TEMPERATURE_PIN = 34;
constexpr uint32_t PWM_FREQUENCY = 1000;
constexpr uint8_t PWM_BITS = 10;
constexpr float LIMIT_C = 70.0f;

void setup() {
  Serial.begin(115200);
  analogReadResolution(12);
  analogSetPinAttenuation(TEMPERATURE_PIN, ADC_11db);
  ledcAttach(POWER_PIN, PWM_FREQUENCY, PWM_BITS);
  ledcWrite(POWER_PIN, 0);
  Serial.println("Power Lab prêt");
}

void loop() {
  // NTC 10 kΩ / B3950 vers GND, résistance 10 kΩ vers 3,3 V.
  const float voltage = analogReadMilliVolts(TEMPERATURE_PIN) / 1000.0f;
  const int raw = analogRead(TEMPERATURE_PIN);
  const bool sensorValid = raw > 64 && raw < 4090 && voltage > 0.05f && voltage < 3.25f;
  float temperature = NAN;
  if (sensorValid) {
    const float resistance = 10000.0f * voltage / (3.3f - voltage);
    temperature = 1.0f / (1.0f / 298.15f + logf(resistance / 10000.0f) / 3950.0f) - 273.15f;
  }
  // Défaut de sonde et surtempérature coupent la charge.
  const bool enabled = sensorValid && temperature < LIMIT_C;
  ledcWrite(POWER_PIN, enabled ? 512 : 0);
  Serial.printf("T=%.1f C | PWM=%s\n", temperature, enabled ? "50%" : "0%");
  delay(100);
}
