// HD44780 4-bit backpack: PCF8574 @0x27, P0=RS P1=RW P2=E P3=BL P4..7=data.
// Uses only the Arduino core Wire library. Respect the controller's busy times.
#include <Arduino.h>
#include <Wire.h>
static void lcdNibble(uint8_t data) {
  Wire.beginTransmission(0x27); Wire.write(data | 8 | 4); Wire.endTransmission();
  delayMicroseconds(2);
  Wire.beginTransmission(0x27); Wire.write((data | 8) & ~4); Wire.endTransmission();
  delayMicroseconds(45);
}
static void lcdByte(uint8_t data, bool rs = false) {
  lcdNibble((data & 0xf0) | (rs ? 1 : 0));
  lcdNibble((data << 4) | (rs ? 1 : 0));
}
static void lcdInit() {
  Wire.begin(21, 22); delay(30);
  lcdNibble(0x30); delay(5); lcdNibble(0x30); delayMicroseconds(150);
  lcdNibble(0x30); lcdNibble(0x20); lcdByte(0x28); lcdByte(0x0c);
  lcdByte(0x06); lcdByte(0x01); delay(2);
}
static void lcdLine(uint8_t row, const char* text) {
  lcdByte(0x80 | (row ? 0x40 : 0));
  for (int i=0; i<16; ++i) { const char c=*text; lcdByte(c ? *text++ : ' ',true); }
}
