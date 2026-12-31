#include <cmath>
#include <iostream>
#include <string>
#include <vector>

namespace circuitfab {

struct ComponentCheck {
  std::string id;
  double voltage;
  double resistanceOhms;
  double maxPowerWatts;
};

struct ValidationResult {
  bool ok;
  double currentAmps;
  double powerWatts;
  std::string message;
};

ValidationResult validateResistorLoad(const ComponentCheck& c) {
  if (c.resistanceOhms <= 0.0 || !std::isfinite(c.resistanceOhms)) {
    return {false, 0.0, 0.0, c.id + ": invalid resistance"};
  }
  if (!std::isfinite(c.voltage)) {
    return {false, 0.0, 0.0, c.id + ": invalid voltage"};
  }
  const double current = c.voltage / c.resistanceOhms;
  const double power = current * current * c.resistanceOhms;
  if (power > c.maxPowerWatts) {
    return {false, current, power, c.id + ": power rating exceeded"};
  }
  return {true, current, power, c.id + ": within safe operating limits"};
}

}  // namespace circuitfab

int main() {
  const std::vector<circuitfab::ComponentCheck> checks = {
      {"R1_safe_led", 3.2, 220.0, 0.25},
      {"R2_overloaded", 12.0, 100.0, 0.25},
  };

  for (const auto& item : checks) {
    const auto res = circuitfab::validateResistorLoad(item);
    std::cout << (res.ok ? "[PASS] " : "[WARN] ") << res.message
              << " (I=" << res.currentAmps << "A, P=" << res.powerWatts << "W)\n";
  }
  return 0;
}


