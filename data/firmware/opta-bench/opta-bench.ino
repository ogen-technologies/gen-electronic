// Reference client for Arduino Opta Ethernet, ArduinoModbus and ArduinoRS485.
// Only Modbus registers of the simulated actuator are addressed.
#include <Ethernet.h>
#include <ArduinoModbus.h>
EthernetClient socketClient;
ModbusTCPClient plant(socketClient);
IPAddress controller(192, 168, 10, 20);
IPAddress simulator(192, 168, 10, 10);
constexpr uint16_t port = 1502;
constexpr uint16_t axis = 0;
unsigned long epoch, lastScan;
bool armed = false;

void setup() {
  Serial.begin(115200);
  Ethernet.begin(controller);
  Serial.println("Envoyer A pour armer, S pour arreter.");
}
void loop() {
  if (Serial.available()) {
    char key = Serial.read();
    if (key == 'S') {
      if (plant.connected()) plant.holdingRegisterWrite(1, axis, 0);
      plant.stop();
      armed = false;
    } else if (key == 'A' && !armed) {
      armed = plant.begin(simulator, port);
      epoch = millis();
    }
  }
  if (!armed || millis() - lastScan < 100) return;
  lastScan = millis();
  uint16_t demand = ((lastScan - epoch) / 1500) % 2 ? 0 : 10000;
  if (!plant.connected() || !plant.holdingRegisterWrite(1, axis, demand)) {
    plant.stop();
    armed = false;
    return;
  }
  long position = plant.inputRegisterRead(1, 16 + 3 * axis);
  if (position < 0) { plant.stop(); armed = false; return; }
  Serial.print(lastScan - epoch);
  Serial.print(',');
  Serial.println(static_cast<int16_t>(position) / 10.0);
}
