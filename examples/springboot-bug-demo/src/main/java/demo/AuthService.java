package demo;

public class AuthService {
  public String login(String username) {
    return username.trim().toLowerCase();
  }
}
