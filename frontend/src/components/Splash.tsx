const Splash = () => {
  return (
    <div
      style={{
        height: "var(--app-h)",
        width: "100%",
        backgroundColor: "#000000",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <img
        src="/nexachat-logo.svg"
        alt="NexaChat"
        style={{
          height: "56px",
          objectFit: "contain",
        }}
      />
    </div>
  );
};

export default Splash;
